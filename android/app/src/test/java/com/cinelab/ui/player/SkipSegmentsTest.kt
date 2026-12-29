package com.cinelab.ui.player

import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class SkipSegmentsTest {
    @Test fun `theintrodb v4 accepts tvdb identity and null credits end`() {
        val segments = parseTheIntroDb("""{"tvdb_id":42,"intro":[{"start_ms":null,"end_ms":10000}],"credits":[{"start_ms":80000,"end_ms":null}]}""", 100_000)
        assertEquals(listOf(SkipSegment(SkipKind.INTRO, 0, 10_000), SkipSegment(SkipKind.OUTRO, 80_000, 100_000)), segments)
        assertTrue(parseTheIntroDb("""{"tmdb_id":10,"intro":[{"start_ms":0,"end_ms":10000}]}""", 100_000).isEmpty())
    }

    @Test fun `aniskip seconds rescale to actual duration and not-found stays empty`() {
        val body = """{"found":true,"results":[{"skipType":"mixed-op","interval":{"startTime":10.5,"endTime":20.5},"episodeLength":100}]}"""
        assertEquals(listOf(SkipSegment(SkipKind.INTRO, 21_000, 41_000)), parseAniSkip(body, 200_000))
        assertTrue(parseAniSkip("""{"found":false,"results":[]}""", 200_000).isEmpty())
        assertTrue(parseAniSkipHttpResponse(404, body, 200_000).isEmpty())
        assertEquals(parseAniSkip(body, 200_000), parseAniSkipHttpResponse(200, body, 200_000))
    }

    @Test fun `introdb fallback and invalid ranges`() {
        val body = """{"intro":{"start_ms":2000,"end_ms":12000},"outro":{"start_ms":90000,"end_ms":99000}}"""
        assertEquals(listOf(SkipSegment(SkipKind.INTRO, 2_000, 12_000), SkipSegment(SkipKind.OUTRO, 90_000, 99_000)), parseIntroDb(body, 100_000))
        assertNull(normalizeSkipSegment(SkipKind.INTRO, 1_000, 3_000, 100_000))
        assertNull(normalizeSkipSegment(SkipKind.INTRO, 101_000, 110_000, 100_000))
        assertNull(normalizeSkipSegment(SkipKind.OUTRO, 90_000, null, 0))
    }

    @Test fun `visibility requires real timestamp and is hidden at eof`() {
        assertFalse(skipSegmentVisible(null, 0, 100_000, false))
        val segment = SkipSegment(SkipKind.INTRO, 10_000, 20_000)
        assertFalse(skipSegmentVisible(segment, 9_999, 100_000, false))
        assertTrue(skipSegmentVisible(segment, 10_000, 100_000, false))
        assertFalse(skipSegmentVisible(segment, 20_000, 100_000, false))
        assertFalse(skipSegmentVisible(segment, 15_000, 100_000, true))
    }
}
