package com.lagradost.cloudstream3.utils.downloader

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DownloadResponseValidationTest {
    @Test fun `reject error pages and malformed resume responses`() {
        assertTrue(validDownloadResponse(200, 0, null, "video/mp4"))
        assertTrue(validDownloadResponse(206, 10, "bytes 10-99/100", "application/octet-stream"))
        assertFalse(validDownloadResponse(404, 0, null, "video/mp4"))
        assertFalse(validDownloadResponse(200, 0, null, "text/html; charset=utf-8"))
        assertFalse(validDownloadResponse(200, 10, null, "video/mp4"))
        assertFalse(validDownloadResponse(206, 10, "bytes 0-99/100", "video/mp4"))
        assertFalse(validDownloadResponse(206, 10, null, "video/mp4"))
    }

    @Test fun `known exact length and no pending chunks required for completion`() {
        assertTrue(completeDownloadBytes(1000, 1000, 0))
        assertFalse(completeDownloadBytes(990, 1000, 0))
        assertFalse(completeDownloadBytes(1000, null, 0))
        assertFalse(completeDownloadBytes(1000, 1000, 1))
    }
}
