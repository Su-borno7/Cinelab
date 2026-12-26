package com.cinelab.ui.downloads

import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.ui.result.ResultEpisode
import com.lagradost.cloudstream3.ui.result.VideoWatchState
import com.lagradost.cloudstream3.utils.ExtractorLink
import com.lagradost.cloudstream3.utils.ExtractorLinkType
import com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadQueueItem
import com.lagradost.cloudstream3.utils.downloader.DownloadQueueManager.EnqueueResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class DownloadPickerBackendTest {
    private fun item(parent: Int, episodeId: Int): DownloadQueueItem {
        val episode = ResultEpisode("Show", "Episode", null, 2, 1, 1, "opaque-data", "Provider",
            episodeId, 0, 0L, 0L, null, null, null, TvType.TvSeries, parent, VideoWatchState.None)
        return DownloadQueueItem(episode, false, "Show", TvType.TvSeries, null, "Provider", parent, "https://example.test/show")
    }

    @Suppress("DEPRECATION")
    private fun source(type: ExtractorLinkType, url: String) = ExtractorLink(
        source = "Provider", name = "Mirror", url = url, referer = "https://example.test/",
        quality = 720, headers = mapOf("Authorization" to "secret"), type = type,
    )

    @Test fun `selected link and distinct episode and parent ids are passed intact and duplicates surfaced`() {
        val link = source(ExtractorLinkType.VIDEO, "https://example.test/movie.mp4?token=secret")
        val queued = mutableSetOf<Int>()
        val submit: (com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadQueueWrapper) -> EnqueueResult = { wrapper ->
            assertEquals(42, wrapper.parentId)
            assertEquals(43, wrapper.id)
            assertSame(link, wrapper.downloadItem!!.links!!.single())
            if (queued.add(wrapper.id)) EnqueueResult.QUEUED else EnqueueResult.ALREADY_QUEUED
        }
        assertEquals(DownloadPickerBackend.SubmitResult.Queue(EnqueueResult.QUEUED), DownloadPickerBackend.submit(item(42, 43), link, submit))
        assertEquals(DownloadPickerBackend.SubmitResult.Queue(EnqueueResult.ALREADY_QUEUED), DownloadPickerBackend.submit(item(42, 43), link, submit))
    }

    @Test fun `episode ids follow the existing series and anime result mapping`() {
        assertEquals(200_146, DownloadPickerBackend.seriesEpisodeId(140, 2, 5))
        assertEquals(146, DownloadPickerBackend.seriesEpisodeId(140, null, 5))
        assertEquals(1_020_145, DownloadPickerBackend.animeEpisodeId(140, 2, 5, 1))
    }

    @Test fun `unsupported source never reaches queue`() {
        for ((type, url) in listOf(ExtractorLinkType.DASH to "https://example.test/a.mpd", ExtractorLinkType.M3U8 to "file:///sdcard/a.m3u8")) {
            val result = DownloadPickerBackend.submit(item(42, 43), source(type, url)) { error("must not enqueue") }
            assertTrue(result is DownloadPickerBackend.SubmitResult.Unsupported)
        }
    }
    @Test fun `experimental HLS source reaches legacy queue intact`() {
        val link = source(ExtractorLinkType.M3U8, "https://example.test/playlist.m3u8?token=secret")
        val result = DownloadPickerBackend.submit(item(42, 43), link) { wrapper ->
            assertEquals(43, wrapper.id)
            assertSame(link, wrapper.downloadItem!!.links!!.single())
            EnqueueResult.QUEUED
        }
        assertEquals(DownloadPickerBackend.SubmitResult.Queue(EnqueueResult.QUEUED), result)
    }

    @Test fun `only accepted enqueue outcomes dismiss picker`() {
        assertTrue(downloadEnqueueConfirmation(EnqueueResult.QUEUED) != null)
        assertTrue(downloadEnqueueConfirmation(EnqueueResult.ALREADY_QUEUED) != null)
        assertTrue(downloadEnqueueConfirmation(EnqueueResult.ALREADY_COMPLETE) != null)
        assertEquals(null, downloadEnqueueConfirmation(EnqueueResult.START_FAILED))
        assertEquals(null, downloadEnqueueConfirmation(EnqueueResult.UNAVAILABLE))
    }

}
