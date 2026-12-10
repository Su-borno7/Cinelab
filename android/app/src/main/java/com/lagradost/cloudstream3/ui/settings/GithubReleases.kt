package com.lagradost.cloudstream3.ui.settings

import com.fasterxml.jackson.annotation.JsonProperty
import com.lagradost.cloudstream3.app
import com.lagradost.cloudstream3.utils.HttpEtagCache
import com.lagradost.cloudstream3.utils.AppUtils.parseJson
import com.lagradost.cloudstream4.viewmodels.GithubFile
import com.lagradost.cloudstream4.viewmodels.GithubRepository
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.io.FileNotFoundException

object GithubReleases : GithubRepository {
    @Serializable
    private data class GithubAsset(
        @JsonProperty("name") @SerialName("name") val name: String,
        @JsonProperty("size") @SerialName("size") val size: Int, // Size in bytes
        @JsonProperty("browser_download_url") @SerialName("browser_download_url") val browserDownloadUrl: String,
        @JsonProperty("content_type") @SerialName("content_type") val contentType: String, // application/vnd.android.package-archive
        @JsonProperty("digest") @SerialName("digest") val digest: String? = null, // sha256:..., may be null
    )

    @Serializable
    private data class GithubRelease(
        @JsonProperty("tag_name") @SerialName("tag_name") val tagName: String, // Version code
        @JsonProperty("body") @SerialName("body") val body: String? = null, // Description, may be null
        @JsonProperty("assets") @SerialName("assets") val assets: List<GithubAsset>,
        @JsonProperty("target_commitish") @SerialName("target_commitish") val targetCommitish: String, // Branch
        @JsonProperty("prerelease") @SerialName("prerelease") val prerelease: Boolean,
        @JsonProperty("node_id") @SerialName("node_id") val nodeId: String,
        @JsonProperty("created_at") @SerialName("created_at") val createdAt: String, // YYYY-MM-DDTHH:MM:SSZ
    )

    @Serializable
    private data class GithubObject(
        @JsonProperty("sha") @SerialName("sha") val sha: String, // SHA-256 hash
        //@JsonProperty("type") @SerialName("type") val type: String,
        ///@JsonProperty("url") @SerialName("url") val url: String,
    )

    @Serializable
    private data class GithubTag(
        //@JsonProperty("node_id") @SerialName("node_id") val nodeId: String,
        @JsonProperty("object") @SerialName("object") val githubObject: GithubObject,
    )

    const val APK_USERNAME = "Su-borno7"
    const val APK_REPOSITORY = "Cinelab"
    const val APK_PRERELEASE = "pre-release"
    const val APK_CONTENT_TYPE = "application/vnd.android.package-archive"

    private val defaultHeaders = mapOf("Accept" to "application/vnd.github.v3+json")

    /**
     * APK assets are normally tagged application/vnd.android.package-archive, but
     * hand-uploaded assets can carry any content type — accept an .apk file name too.
     */
    private fun isApkAsset(asset: GithubAsset): Boolean =
        asset.contentType == APK_CONTENT_TYPE || asset.name.endsWith(".apk", ignoreCase = true)

    private val versionRegex = Regex("""(\d+)\.(\d+)\.(\d+)""")

    /**
     * GitHub answers rate limiting (and other failures) with a JSON *object* while the
     * callers expect arrays/single objects; parse safely and surface a short, human message.
     * The HTTP status is included so the Settings → Updates error dialog can show it.
     */
    private fun githubFailure(body: String?, code: Int? = null): Exception {
        val rateLimited = body != null && (
            body.contains("rate limit", ignoreCase = true) ||
                body.contains("rate_limit", ignoreCase = true) ||
                body.contains("API rate limit", ignoreCase = true)
            )
        val statusSuffix = code?.let { " (HTTP $it)" }.orEmpty()
        return Exception(
            if (rateLimited) {
                "GitHub’s update limit was reached for this network (shared IPs run out of free requests)$statusSuffix. Try again in a bit, or download the APK from github.com/Su-borno7/Cinelab/releases."
            } else {
                "GitHub returned an unreadable response$statusSuffix while checking for updates. Check your connection and try again."
            }
        )
    }

    @Throws
    override suspend fun getSha(
        userName: String,
        repository: String,
        tag: String,
    ): String {
        val response = app.get(
            url = "https://api.github.com/repos/$userName/$repository/git/ref/tags/$tag",
            headers = defaultHeaders
        )
        return response.parsedSafe<GithubTag>()?.githubObject?.sha
            ?: throw githubFailure(response.text, response.code)
    }

    @Throws
    override suspend fun getRelease(
        userName: String,
        repository: String,
        prerelease: Boolean,
        prereleaseTag: String,
        contentType: String,
    ): GithubFile {
        val latestRelease: GithubRelease = if (prerelease) {
            // Find the release object
            // https://docs.github.com/en/rest/releases/releases?apiVersion=2026-03-10#get-a-release-by-tag-name
            val url = "https://api.github.com/repos/$userName/$repository/releases/tags/$prereleaseTag"
            val response = app.get(url = url, headers = defaultHeaders)
            response.parsedSafe<GithubRelease>() ?: throw githubFailure(response.text, response.code)
        } else {
            // Do not use /releases/latest here: it returns the most recent non-prerelease
            // release repo-wide, which may be a desktop-only release with no APK attached.
            // Instead pick the newest non-prerelease release that actually carries an
            // asset of the requested content type, by semver.
            // ETag-cached so repeat checks don't burn the 60 req/h unauthenticated budget.
            val url = "https://api.github.com/repos/$userName/$repository/releases?per_page=30"
            val cached = HttpEtagCache.get(url, defaultHeaders)
            val releases = try {
                parseJson<Array<GithubRelease>>(cached.body)
            } catch (_: Exception) {
                null
            } ?: throw githubFailure(cached.body, cached.code)
            releases
                .filter { release -> !release.prerelease }
                .mapNotNull { release ->
                    val asset = release.assets.firstOrNull { asset -> isApkAsset(asset) }
                        ?: return@mapNotNull null
                    val version = versionRegex.find(asset.name)?.groupValues?.let {
                        Triple(it[1].toInt(), it[2].toInt(), it[3].toInt())
                    }
                    Pair(release to asset, version ?: Triple(0, 0, 0))
                }
                .maxWithOrNull(compareBy({ it.second.first }, { it.second.second }, { it.second.third }))
                ?.first
                ?.first
                ?: throw FileNotFoundException()
        }

        // Find the first correct asset, given that we might have other binaries we release in the same version
        val foundAsset = latestRelease.assets.firstOrNull { asset -> isApkAsset(asset) }

        if (foundAsset == null) {
            throw FileNotFoundException()
        }

        return GithubFile(
            digest = foundAsset.digest,
            downloadUrl = foundAsset.browserDownloadUrl,
            displayName = foundAsset.name.substringBeforeLast("."),
            changeLog = latestRelease.body.orEmpty(),
            tagName = latestRelease.tagName,
            nodeId = latestRelease.nodeId
        )
    }
}