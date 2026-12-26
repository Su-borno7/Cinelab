package com.lagradost.cloudstream3.utils.downloader

import com.lagradost.cloudstream3.StubApplication
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.ui.result.ResultEpisode
import com.lagradost.cloudstream3.ui.result.VideoWatchState
import com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadQueueItem
import com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager.DownloadActionType
import com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager.DownloadType
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = StubApplication::class)
class DownloadTerminalStateTest {
    private fun instance(id: Int): VideoDownloadManager.EpisodeDownloadInstance {
        val episode = ResultEpisode("Title", "Episode", null, 1, 1, 1, "data", "Provider",
            id, 0, 0L, 0L, null, null, null, TvType.TvSeries, 41, VideoWatchState.None)
        val item = DownloadQueueItem(episode, false, "Title", TvType.TvSeries, null, "Provider", 41, "url")
        return VideoDownloadManager.EpisodeDownloadInstance(RuntimeEnvironment.getApplication(), item.toWrapper())
    }

    @Test fun `failure stop event cannot turn failure into cancellation`() {
        val id = 42001
        val instance = instance(id)
        val observed = mutableListOf<DownloadType>()
        val listener: (Pair<Int, DownloadType>) -> Unit = { if (it.first == id) observed.add(it.second) }
        // Simulate the queue service receiving the stop event emitted by cleanup.
        val stop: (Pair<Int, DownloadActionType>) -> Unit = {
            if (it.first == id && it.second == DownloadActionType.Stop) instance.cancelDownload()
        }
        VideoDownloadManager.downloadStatusEvent += listener
        VideoDownloadManager.downloadEvent += stop
        try {
            instance.isFailed = true
            assertTrue(instance.isFailed)
            assertFalse(instance.isCancelled)
            assertEquals(listOf(DownloadType.IsFailed), observed)
        } finally {
            VideoDownloadManager.downloadStatusEvent -= listener
            VideoDownloadManager.downloadEvent -= stop
            VideoDownloadManager.downloadStatus.remove(id)
        }
    }

    @Test fun `cancellation remains stopped rather than failed on cleanup`() {
        val id = 42002
        val instance = instance(id)
        instance.cancelDownload()
        try {
            assertTrue(instance.isCancelled)
            assertFalse(shouldMarkDownloadFailed(completed = false, cancelled = true))
            assertEquals(DownloadType.IsStopped, VideoDownloadManager.downloadStatus[id])
            assertTrue(shouldMarkDownloadFailed(completed = false, cancelled = false))
            assertFalse(shouldMarkDownloadFailed(completed = true, cancelled = false))
        } finally {
            VideoDownloadManager.downloadStatus.remove(id)
        }
    }
}
