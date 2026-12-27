package com.cinelab.ui.player

import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@OptIn(UnstableApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = com.lagradost.cloudstream3.StubApplication::class)
class SessionSubtitleParserTest {
    @Test fun `vtt cue timing follows offset and seek positions`() {
        val bytes = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello\n".toByteArray()
        val (mime, subtitle) = parseSessionSubtitle(bytes, "subtitle.vtt", "subtitle.vtt")
        assertEquals("text/vtt", mime)
        fun text(pos: Long, offset: Long) = sessionCuesAt(subtitle, pos, offset).map { it.text.toString() }
        assertTrue(text(1_250_000, 500_000).isEmpty())
        assertEquals(listOf("Hello"), text(1_500_000, 500_000))
        assertTrue(text(2_500_000, 500_000).isEmpty())
        assertEquals(listOf("Hello"), text(500_000, -500_000))
        assertTrue(text(1_500_000, -500_000).isEmpty())
        assertEquals(listOf("Hello"), text(1_500_000, 0)) // seek backwards
    }

    @Test fun `subrip is parsed`() {
        val bytes = "1\n00:00:01,000 --> 00:00:02,000\nHello\n\n".toByteArray()
        val (mime, subtitle) = parseSessionSubtitle(bytes, "captions.srt", "captions.srt")
        assertEquals("application/x-subrip", mime)
        assertEquals(listOf("Hello"), sessionCuesAt(subtitle, 1_500_000, 0).map { it.text.toString() })
    }
}
