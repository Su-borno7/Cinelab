package com.lagradost.cloudstream3.utils.downloader

import com.lagradost.cloudstream3.StubApplication
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.ui.result.ResultEpisode
import com.lagradost.cloudstream3.ui.result.VideoWatchState
import com.lagradost.cloudstream3.utils.ExtractorLink
import com.lagradost.cloudstream3.utils.ExtractorLinkType
import com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadQueueItem
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = StubApplication::class)
class DownloadRetryStoreTest {
    @Suppress("DEPRECATION")
    @Test fun `retry wrapper survives recovery marker removal and retains selected source`() {
        val context = RuntimeEnvironment.getApplication()
        val id = 189020
        val episode = ResultEpisode("Title", "Episode", null, 1, 1, 1, "episode-data", "Provider",
            id, 0, 0L, 0L, null, null, null, TvType.TvSeries, 189000, VideoWatchState.None)
        val link = ExtractorLink(source = "Provider", name = "Source", url = "https://example.test/a.mp4?token=secret",
            referer = "https://example.test/", quality = 720, headers = mapOf("Authorization" to "secret"), type = ExtractorLinkType.VIDEO)
        val wrapper = DownloadQueueItem(episode, false, "Title", TvType.TvSeries, null, "Provider", 189000,
            "https://example.test/title", links = listOf(link)).toWrapper()
        try {
            assertTrue(DownloadRetryStore.save(context, wrapper))
            val restored = DownloadRetryStore.get(context, id)
            assertNotNull(restored)
            assertEquals(id, restored?.id)
            assertEquals(189000, restored?.parentId)
            assertEquals(link.url, restored?.downloadItem?.links?.single()?.url)
            assertEquals(link.headers, restored?.downloadItem?.links?.single()?.headers)
            assertEquals(link.referer, restored?.downloadItem?.links?.single()?.referer)
        } finally {
            DownloadRetryStore.remove(context, id)
        }
        assertNull(DownloadRetryStore.get(context, id))
    }
}
