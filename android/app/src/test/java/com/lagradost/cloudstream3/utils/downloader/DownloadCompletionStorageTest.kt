package com.lagradost.cloudstream3.utils.downloader

import android.net.Uri
import com.lagradost.cloudstream3.StubApplication
import com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadedFileInfoResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = StubApplication::class)
class DownloadCompletionStorageTest {
    @Test fun `only confirmed local files are eligible for offline playback`() {
        val context = RuntimeEnvironment.getApplication()
        val id = 71394
        val file = DownloadedFileInfoResult(1000, 1000, Uri.parse("file:///data/video.mp4"))
        val content = file.copy(path = Uri.parse("content://example/video"))
        val remote = file.copy(path = Uri.parse("https://example.test/video.mp4"))
        try {
            DownloadCompletion.clear(context, id)
            assertNull(DownloadCompletion.playableUri(context, id, file))
            DownloadCompletion.record(context, id, file.copy(fileLength = 990))
            assertNull(DownloadCompletion.playableUri(context, id, file))
            DownloadCompletion.record(context, id, file)
            assertEquals(file.path, DownloadCompletion.playableUri(context, id, file))
            assertNull(DownloadCompletion.playableUri(context, id, content))
            assertNull(DownloadCompletion.playableUri(context, id, remote))
            DownloadCompletion.record(context, id, content)
            assertEquals(content.path, DownloadCompletion.playableUri(context, id, content))
            DownloadCompletion.record(context, id, file)
            assertNull(DownloadCompletion.playableUri(context, id, file.copy(fileLength = 999)))
            assertNull(DownloadCompletion.playableUri(context, id, null))
            DownloadCompletion.clear(context, id)
            assertNull(DownloadCompletion.playableUri(context, id, file))
        } finally {
            DownloadCompletion.clear(context, id)
        }
    }
}
