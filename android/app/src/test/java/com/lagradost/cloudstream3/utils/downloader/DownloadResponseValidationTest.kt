package com.lagradost.cloudstream3.utils.downloader

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DownloadResponseValidationTest {
    @Test fun `reject error pages and malformed resume responses`() {
        assertTrue(validDownloadResponse(200, 0, null, "video/mp4"))
        assertTrue(validDownloadResponse(206, 10, "bytes 10-99/100", "application/octet-stream"))
        assertFalse(validDownloadResponse(404, 0, null, "video/mp4"))
        assertFalse(validDownloadResponse(200, 0, null, "text/html; charset=utf-8"))
        assertFalse(validDownloadResponse(200, 0, null, "application/dash+xml"))
        assertFalse(validDownloadResponse(200, 0, null, "Application/Vnd.Apple.MpegURL; charset=utf-8"))
        assertTrue(validDownloadResponse(200, 0, null, null))
        assertFalse(validDownloadResponse(200, 10, null, "video/mp4"))
        assertFalse(validDownloadResponse(206, 10, "bytes 0-99/100", "video/mp4"))
        assertFalse(validDownloadResponse(206, 10, null, "video/mp4"))
        assertFalse(validDownloadResponse(206, 10, "bytes 10-99/101", "video/mp4", expectedTotal = 100))
        assertFalse(validDownloadResponse(206, 10, "bytes 10-100/100", "video/mp4"))
        assertFalse(validDownloadResponse(200, 0, null, "video/mp4", contentEncoding = "gzip"))
        assertTrue(validDownloadResponse(206, 10, "bytes 10-99/100", "video/mp4", expectedTotal = 100))
    }

    @Test fun `unknown length succeeds after clean EOF with no missing chunks`() {
        assertTrue(completeDownloadBytes(1000, null, 0, completedChunks = 1, totalChunks = 1))
        assertFalse(completeDownloadBytes(0, null, 0, completedChunks = 1, totalChunks = 1))
        assertFalse(completeDownloadBytes(1000, null, 0, completedChunks = 0, totalChunks = 1))
        assertFalse(completeDownloadBytes(1000, null, 1, completedChunks = 1, totalChunks = 1))
        assertTrue(completeDownloadBytes(1000, 1000, 0, completedChunks = 2, totalChunks = 2))
        assertFalse(completeDownloadBytes(990, 1000, 0, completedChunks = 2, totalChunks = 2))
        assertFalse(completeDownloadBytes(1000, 1000, 0, completedChunks = 1, totalChunks = 2))
    }

    @Test fun `only finite fully written HLS segment sets can complete`() {
        assertTrue(completeHlsSegments(1000, 4, 4, 0, true))
        assertFalse(completeHlsSegments(1000, 3, 4, 0, true))
        assertFalse(completeHlsSegments(1000, 4, 4, 1, true))
        assertFalse(completeHlsSegments(1000, 4, 4, 0, false))
        assertFalse(completeHlsSegments(0, 0, 0, 0, true))
    }

    @Test fun `byte transfer encoding overrides provider compression header`() {
        assertEquals(mapOf("Authorization" to "secret", "Accept-Encoding" to "identity"),
            identityEncoding(mapOf("accept-encoding" to "gzip", "Authorization" to "secret")))
    }

    @Test fun `diagnostics never include provider exception text`() {
        val failure = java.io.IOException("https://example.test/episode?token=secret Authorization: Bearer secret")
        assertEquals("Download failed: IOException", describeDownloadFailure("Download failed", failure))
        assertTrue(describeDownloadFailure("Download failed", java.io.IOException(
            "Incomplete transfer: written=99, expected=100, chunks=1/1, pending=0")).contains("written=99"))
    }
    @Test fun `resume at or beyond reported total restarts instead of requesting an invalid range`() {
        assertTrue(canUseDownloadRanges(true, 1000, 999))
        assertFalse(canUseDownloadRanges(true, 1000, 1000))
        assertFalse(canUseDownloadRanges(true, 1000, 1001))
        assertFalse(canUseDownloadRanges(true, null, 10))
        assertFalse(canUseDownloadRanges(false, 1000, 10))
    }

}
