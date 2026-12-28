package com.cinelab.ui.updates

import com.fasterxml.jackson.databind.ObjectMapper
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.suspendCancellableCoroutine
import java.net.URI
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Response
import java.io.IOException
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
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

internal data class UpdateRelease(
    val version: AppVersion,
    val url: String,
    val notes: String,
    val apkUrl: String? = null,
    val sha256: String? = null,
)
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

/** Exact allowlist; redirects must be checked again before requesting them. */
internal fun trustedUpdateUrl(value: String?): Boolean {
    if (value.isNullOrBlank()) return false
    return try {
        val uri = URI(value)
        uri.scheme.equals("https", true) && uri.host?.lowercase() in setOf(
            "github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"
        ) && uri.userInfo == null && (uri.port == -1 || uri.port == 443)
    } catch (_: Exception) { false }
}

internal fun validInitialApkUrl(value: String?): Boolean = trustedUpdateUrl(value) && try {
    val uri = URI(value)
    // CDN asset URLs can be opaque; selection separately requires an .apk asset name.
    uri.path?.endsWith(".apk", ignoreCase = true) == true ||
        uri.host.equals("objects.githubusercontent.com", true) ||
        uri.host.equals("release-assets.githubusercontent.com", true)
} catch (_: Exception) { false }

/** Use the asset digest first; a release note checksum must identify this exact asset. */
internal fun updateAssetDigest(metadata: String?, body: String, assetName: String, allowGeneric: Boolean = false): String? {
    if (!metadata.isNullOrBlank() && metadata.startsWith("sha256:", ignoreCase = true)) {
        val value = metadata.substringAfter(':')
        require(value.matches(Regex("[a-fA-F0-9]{64}"))) { "Invalid SHA-256 digest" }
        return value.lowercase()
    }
    val checksum = Regex("(?i)(?<![a-f0-9])[a-f0-9]{64}(?![a-f0-9])")
    val matches = body.lineSequence().filter { it.contains(assetName) }
        .flatMap { checksum.findAll(it).map { match -> match.value.lowercase() } }.distinct().toList()
    require(matches.size <= 1) { "Conflicting SHA-256 digests" }
    if (matches.isNotEmpty()) return matches.single()
    if (!allowGeneric) return null
    val labeled = Regex("(?i)\\bsha[- ]?256\\b\\s*[:=]\\s*([a-f0-9]{64})(?![a-f0-9])")
        .findAll(body).map { it.groupValues[1].lowercase() }.distinct().toList()
    require(labeled.size <= 1) { "Conflicting SHA-256 digests" }
    return labeled.singleOrNull()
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
            val body = release.path("body").asText("")
            val apkAssets = release.path("assets").takeIf { it.isArray }?.filter { item ->
                item.path("name").asText("").endsWith(".apk", ignoreCase = true)
            }.orEmpty()
            val asset = apkAssets.firstOrNull { validInitialApkUrl(it.path("browser_download_url").asText(null)) }
            val apk = asset?.path("browser_download_url")?.asText(null)
            val digest = if (asset != null) updateAssetDigest(asset.path("digest").asText(null), body,
                asset.path("name").asText(""), allowGeneric = apkAssets.size == 1) else null
            UpdateRelease(version, apk ?: safeGithubUrl(release.path("html_url").asText(null)) ?: RELEASES_PAGE,
                body.take(2_000), apkUrl = apk, sha256 = digest)
        }.maxByOrNull { it.version }
        if (latest == null) UpdateCheckResult.UpToDate else UpdateCheckResult.Available(latest)
    } catch (_: Exception) { UpdateCheckResult.Failed }
}

internal class AppUpdateChecker(private val fetch: (() -> String)? = null) {
    suspend fun check(current: String): UpdateCheckResult = withContext(Dispatchers.IO) {
        try { selectLatestUpdate(if (fetch != null) fetch.invoke() else fetchReleases(), current) }
        catch (e: CancellationException) { throw e }
        catch (_: Exception) { UpdateCheckResult.Failed }
    }
}

private val updateHttpClient = OkHttpClient.Builder()
    .callTimeout(7, TimeUnit.SECONDS)
    .followRedirects(false)
    .followSslRedirects(false)
    .build()

private suspend fun fetchReleases(): String = suspendCancellableCoroutine { continuation ->
    val request = Request.Builder().url(API_URL)
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", "Cinelab-Android").build()
    val call = updateHttpClient.newCall(request)
    continuation.invokeOnCancellation { call.cancel() }
    call.enqueue(object : Callback {
        override fun onFailure(call: Call, error: IOException) {
            if (continuation.isActive) continuation.resumeWithException(error)
        }
        override fun onResponse(call: Call, response: Response) {
            try {
                val body = response.use {
                    check(it.isSuccessful)
                    val reader = (it.body ?: error("Empty response")).charStream()
                    reader.use {
                        val output = StringBuilder()
                        val buffer = CharArray(4096)
                        while (true) {
                            val count = it.read(buffer)
                            if (count < 0) break
                            check(output.length + count <= MAX_RESPONSE_CHARS)
                            output.append(buffer, 0, count)
                        }
                        output.toString()
                    }
                }
                if (continuation.isActive) continuation.resume(body)
            } catch (error: Exception) {
                if (continuation.isActive) continuation.resumeWithException(error)
            }
        }
    })
}
