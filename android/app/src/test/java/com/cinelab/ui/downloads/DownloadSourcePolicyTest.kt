package com.cinelab.ui.downloads

import com.lagradost.cloudstream3.utils.ExtractorLink
import com.lagradost.cloudstream3.utils.ExtractorLinkType
import org.junit.Assert.assertEquals
import org.junit.Test

class DownloadSourcePolicyTest {
    private fun check(url: String, type: ExtractorLinkType = ExtractorLinkType.VIDEO, drm: Boolean = false, audio: Boolean = false) =
        DownloadSourcePolicy.check(url, type, drm, audio)

    @Test fun acceptsDirectMp4CandidateWithQueryWithoutExposingUrl() {
        val result = check("https://example.test/Video.MP4?token=secret")
        assertEquals(DownloadSourcePolicy.Result.DIRECT_MP4_CANDIDATE, result)
        assertEquals("Direct file candidate · format not yet verified", result.message)
    }

    @Test fun rejectsUnsupportedManifestsAndSchemesEvenIfMislabelled() {
        assertEquals(DownloadSourcePolicy.Result.HLS_EXPERIMENTAL, check("https://example.test/a.m3u8", ExtractorLinkType.M3U8))
        assertEquals(DownloadSourcePolicy.Result.UNSUPPORTED_SOURCE, check("file:///sdcard/a.m3u8", ExtractorLinkType.M3U8))
        assertEquals(DownloadSourcePolicy.Result.DASH_NOT_AVAILABLE, check("https://example.test/a.mpd", ExtractorLinkType.DASH))
        assertEquals(DownloadSourcePolicy.Result.HLS_MISLABELLED, check("https://example.test/a.m3u8?name=a.mp4"))
        assertEquals(DownloadSourcePolicy.Result.DASH_NOT_AVAILABLE, check("https://example.test/a.mpd"))
        listOf("file:///sdcard/file.mp4", "https://user:pass@example.test/a.mp4", "not a url")
            .forEach { assertEquals(DownloadSourcePolicy.Result.UNSUPPORTED_SOURCE, check(it)) }
    }

    @Test fun acceptsExtensionlessAndDynamicDirectCandidates() {
        listOf("https://example.test/video?id=abc", "http://example.test/get.php?file=video.mp4", "https://example.test/MOVIE.MP4?token=x")
            .forEach { assertEquals(DownloadSourcePolicy.Result.DIRECT_MP4_CANDIDATE, check(it)) }
        assertEquals(DownloadSourcePolicy.Result.DASH_NOT_AVAILABLE, check("https://example.test/a.MPD?token=x"))
        assertEquals(DownloadSourcePolicy.Result.UNSUPPORTED_SOURCE, check("https://example.test/a.mp4", ExtractorLinkType.TORRENT))
    }

    @Test fun rejectsProtectedAndSeparateAudio() {
        val url = "https://example.test/a.mp4"
        assertEquals(DownloadSourcePolicy.Result.DRM_NOT_AVAILABLE, check(url, drm = true))
        assertEquals(DownloadSourcePolicy.Result.SEPARATE_AUDIO_NOT_AVAILABLE, check(url, audio = true))
    }

    @Suppress("DEPRECATION")
    @Test fun examinesOriginalExtractorMetadata() {
        val link = ExtractorLink(source = "provider", name = "source", url = "https://example.test/a.mp4",
            referer = "", quality = 720, headers = emptyMap(), type = ExtractorLinkType.VIDEO)
        assertEquals(DownloadSourcePolicy.Result.DIRECT_MP4_CANDIDATE, DownloadSourcePolicy.check(link))
    }
}
