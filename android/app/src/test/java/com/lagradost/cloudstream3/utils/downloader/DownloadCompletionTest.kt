package com.lagradost.cloudstream3.utils.downloader

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DownloadCompletionTest {
    @Test fun `partial file near completion is never accepted`() {
        assertFalse(DownloadCompletion.matches(null, 990, 1000))
        assertFalse(DownloadCompletion.matches(1000, 990, 1000))
        assertFalse(DownloadCompletion.matches(990, 990, 1000))
        assertFalse(DownloadCompletion.matches(null, 1000, 1000))
    }

    @Test fun `only confirmed matching nonempty file is complete`() {
        assertTrue(DownloadCompletion.matches(1000, 1000, 1000))
        assertFalse(DownloadCompletion.matches(0, 0, 0))
        assertFalse(DownloadCompletion.matches(1000, 1001, 1000))
    }

    @Test fun `partial success is not treated as completed`() {
        assertFalse(VideoDownloadManager.DownloadStatus.PartialSuccess.success)
        assertTrue(VideoDownloadManager.DownloadStatus.PartialSuccess.retrySame)
    }
}
