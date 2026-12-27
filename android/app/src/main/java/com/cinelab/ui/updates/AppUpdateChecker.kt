package com.cinelab.ui.updates

import com.fasterxml.jackson.databind.ObjectMapper
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.net.URI
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit

internal const val RELEASES_PAGE = "https://github.com/Su-borno7/Cinelab/releases"
internal const val UPDATE_CREDIT = "Made With Love 💙 By SUBORNO"
private const val API_URL = "https://api.github.com/repos/Su-borno7/Cinelab/releases?per_page=10"
private const val MAX_RESPONSE_CHARS = 1_000_000

internal data class AppVersion(val major: Long, val minor: Long, val patch: Long) : Comparable<AppVersion> {
    override fun compareTo(other: AppVersion): Int =
        compareValuesBy(this, other, AppVersion::major, AppVersion::minor, AppVersion::patch)
    override fun toString(): String = "$major.$minor.$patch"
}

private val versionPattern = Regex("(?:android-v|v)?(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)")
internal fun parseVersion(value: String): AppVersion? {
    val match = versionPattern.matchEntire(value.trim()) ?: return null
    val parts = match.groupValues.drop(1).map { it.toLongOrNull() ?: return null }
    return AppVersion(parts[0], parts[1], parts[2])
}

internal fun releaseVersion(tag: String): AppVersion? =
    if (tag.startsWith("android-v") || tag.startsWith("v")) parseVersion(tag) else null

internal data class UpdateRelease(val version: AppVersion, val url: String, val notes: String)
internal sealed interface UpdateCheckResult {
    data class Available(val release: UpdateRelease) : UpdateCheckResult
    data object UpToDate : UpdateCheckResult
    data object Failed : UpdateCheckResult
}

/** Only open links controlled by GitHub, never arbitrary URLs from release metadata. */
internal fun safeGithubUrl(value: String?): String? {
    if (value == null) return null
    return try {
        val uri = URI(value)
        if (uri.scheme.equals("https", true) && uri.host.equals("github.com", true) &&
            uri.userInfo == null && (uri.port == -1 || uri.port == 443)) value else null
    } catch (_: Exception) { null }
}

internal fun shouldPromptForUpdate(candidate: AppVersion, skipped: String?, manual: Boolean): Boolean {
    if (manual) return true
    val skippedVersion = skipped?.let(::parseVersion) ?: return true
    return candidate > skippedVersion
}

/** Pure parsing/selection, separate from Android and network for ordinary JVM tests. */
internal fun selectLatestUpdate(json: String, current: String): UpdateCheckResult {
    val currentVersion = parseVersion(current) ?: return UpdateCheckResult.Failed
    return try {
        val releases = ObjectMapper().readTree(json)
        if (!releases.isArray) return UpdateCheckResult.Failed
        val latest = releases.mapNotNull { release ->
            if (release.path("draft").asBoolean(false) || release.path("prerelease").asBoolean(false)) return@mapNotNull null
            val version = releaseVersion(release.path("tag_name").asText("")) ?: return@mapNotNull null
            if (version <= currentVersion) return@mapNotNull null
            val asset = release.path("assets").takeIf { it.isArray }?.firstNotNullOfOrNull { item ->
                if (item.path("name").asText("").endsWith(".apk", ignoreCase = true))
                    safeGithubUrl(item.path("browser_download_url").asText(null)) else null
            }
            UpdateRelease(version, asset ?: safeGithubUrl(release.path("html_url").asText(null)) ?: RELEASES_PAGE,
                release.path("body").asText("").take(2_000))
        }.maxByOrNull { it.version }
        if (latest == null) UpdateCheckResult.UpToDate else UpdateCheckResult.Available(latest)
    } catch (_: Exception) { UpdateCheckResult.Failed }
}

internal class AppUpdateChecker(private val fetch: () -> String = ::fetchReleases) {
    suspend fun check(current: String): UpdateCheckResult = withContext(Dispatchers.IO) {
        try { selectLatestUpdate(fetch(), current) }
        catch (e: CancellationException) { throw e }
        catch (_: Exception) { UpdateCheckResult.Failed }
    }
}

private val updateHttpClient = OkHttpClient.Builder()
    .callTimeout(7, TimeUnit.SECONDS)
    .followRedirects(false)
    .followSslRedirects(false)
    .build()

private fun fetchReleases(): String {
    val request = Request.Builder().url(API_URL)
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", "Cinelab-Android").build()
    updateHttpClient.newCall(request).execute().use { response ->
        check(response.isSuccessful)
        val body = response.body ?: error("Empty response")
        return body.charStream().use { reader ->
            val output = StringBuilder()
            val buffer = CharArray(4096)
            while (true) {
                val count = reader.read(buffer)
                if (count < 0) break
                check(output.length + count <= MAX_RESPONSE_CHARS)
                output.append(buffer, 0, count)
            }
            output.toString()
        }
    }
}
