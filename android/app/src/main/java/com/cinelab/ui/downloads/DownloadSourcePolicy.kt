package com.cinelab.ui.downloads

import com.lagradost.cloudstream3.utils.DrmExtractorLink
import com.lagradost.cloudstream3.utils.ExtractorLink
import com.lagradost.cloudstream3.utils.ExtractorLinkType
import java.net.URI
import java.util.Locale

/**
 * Conservative first-pass candidate check, not proof that a remote response is MP4.
 * The eventual enqueue path must also validate redirects, response type and errors.
 * It must inspect the original ExtractorLink: the player DTO drops DRM and audio metadata.
 */
internal object DownloadSourcePolicy {
    enum class Result(val message: String) {
        DIRECT_MP4_CANDIDATE("Direct file candidate · format not yet verified"),
        HLS_EXPERIMENTAL("HLS via legacy downloader · finite transport streams only"),
        DASH_NOT_AVAILABLE("DASH downloads are not supported"),
        DRM_NOT_AVAILABLE("Protected downloads are not supported"),
        SEPARATE_AUDIO_NOT_AVAILABLE("Sources with separate audio tracks are not supported"),
        HLS_MISLABELLED("HLS manifest is not marked as HLS by the provider"),
        UNSUPPORTED_SOURCE("Only direct HTTP or HTTPS sources are supported"),
    }

    fun isSelectable(result: Result): Boolean =
        result == Result.DIRECT_MP4_CANDIDATE || result == Result.HLS_EXPERIMENTAL

    fun check(link: ExtractorLink): Result = check(
        url = link.url,
        type = link.type,
        isProtected = link is DrmExtractorLink,
        separateAudio = link.audioTracks.isNotEmpty(),
    )

    internal fun check(url: String, type: ExtractorLinkType, isProtected: Boolean, separateAudio: Boolean): Result {
        if (isProtected) return Result.DRM_NOT_AVAILABLE
        if (separateAudio) return Result.SEPARATE_AUDIO_NOT_AVAILABLE
        if (type == ExtractorLinkType.DASH) return Result.DASH_NOT_AVAILABLE
        if (type != ExtractorLinkType.M3U8 && type != ExtractorLinkType.VIDEO) return Result.UNSUPPORTED_SOURCE
        val parsed = try { URI(url) } catch (_: Exception) { return Result.UNSUPPORTED_SOURCE }
        val scheme = parsed.scheme?.lowercase(Locale.ROOT)
        if ((scheme != "http" && scheme != "https") || parsed.host.isNullOrBlank() || parsed.userInfo != null) {
            return Result.UNSUPPORTED_SOURCE
        }
        val path = parsed.path?.lowercase(Locale.ROOT).orEmpty()
        // Some providers label manifests as VIDEO; never save those as a direct file.
        if (path.endsWith(".mpd")) return Result.DASH_NOT_AVAILABLE
        if (type == ExtractorLinkType.M3U8) return Result.HLS_EXPERIMENTAL
        if (path.endsWith(".m3u8")) return Result.HLS_MISLABELLED
        // VIDEO means one HTTP byte stream, not necessarily a URL ending in .mp4.
        // The downloader still rejects HTTP errors, HTML/JSON, and invalid ranges.
        return Result.DIRECT_MP4_CANDIDATE
    }
}
