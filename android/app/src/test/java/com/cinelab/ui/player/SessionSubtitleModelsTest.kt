package com.cinelab.ui.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionSubtitleModelsTest {
    @Test fun `validates web addresses without logging or accepting credentials`() {
        assertTrue(validSubtitleUrl("https://example.test/a.vtt?token=secret"))
        assertTrue(validSubtitleUrl(" http://localhost:8080/a.srt "))
        assertTrue(validSubtitleUrl("https://example.test/download?id=1"))
        listOf("", "file:///tmp/a.srt", "https:///a.vtt", "https://user:pass@example.test/x",
            "https://example.test:99999/x", "https://example.test/a\nX:1", "not a url").forEach {
            assertFalse(it, validSubtitleUrl(it))
        }
    }

    @Test fun `session tracks have stable unique ids and removal is isolated`() {
        val first = SessionSubtitleTracks().add("content://a", "English", "text/vtt")
        val second = first.add("content://a", "English", "text/vtt")
        assertEquals(listOf(0L, 1L), second.tracks.map { it.id })
        val remaining = second.remove(0L).add("https://example.test/a.srt", "SRT", "application/x-subrip")
        assertEquals(listOf(1L, 2L), remaining.tracks.map { it.id })
        assertEquals(2, second.tracks.size)
        assertEquals(remaining, remaining.remove(99))
    }

    @Test fun `offset and seek math clamp at zero and avoid overflow`() {
        assertEquals(1_500_000L, SubtitleTime.cueTimeUs(1_000_000L, 500_000L))
        assertEquals(500_000L, SubtitleTime.cueTimeUs(1_000_000L, -500_000L))
        assertEquals(0L, SubtitleTime.cueTimeUs(100_000L, -500_000L))
        assertEquals(500_000L, SubtitleTime.sourceTimeForSeekUs(1_000_000L, 500_000L))
        assertEquals(1_500_000L, SubtitleTime.sourceTimeForSeekUs(1_000_000L, -500_000L))
        assertEquals(0L, SubtitleTime.sourceTimeForSeekUs(100_000L, 500_000L))
        assertEquals(Long.MAX_VALUE, SubtitleTime.cueTimeUs(Long.MAX_VALUE, 500_000L))
        assertEquals(Long.MAX_VALUE, SubtitleTime.sourceTimeForSeekUs(Long.MAX_VALUE, -500_000L))
    }
}
