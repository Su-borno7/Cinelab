package com.cinelab.ui.player

import org.json.JSONObject

internal enum class SkipKind { INTRO, OUTRO, RECAP }
internal data class SkipSegment(val kind: SkipKind, val startMs: Long, val endMs: Long)

/** Invalid, too-short, and unknown-ended segments never become seek targets. */
internal fun normalizeSkipSegment(kind: SkipKind, startMs: Long?, endMs: Long?, durationMs: Long,
                                  sourceDurationMs: Long? = null): SkipSegment? {
    if (durationMs <= 0 || startMs == null || startMs < 0) return null
    val scale = if (sourceDurationMs != null && sourceDurationMs > 0)
        durationMs.toDouble() / sourceDurationMs.toDouble() else 1.0
    val start = (startMs * scale).toLong()
    val end = if (endMs == null) durationMs else (endMs * scale).toLong()
    if (start >= durationMs || end <= start || end > durationMs || end - start < 3_000L) return null
    return SkipSegment(kind, start, end)
}

internal fun skipSegmentVisible(segment: SkipSegment?, positionMs: Long, durationMs: Long, ended: Boolean): Boolean =
    segment != null && !ended && durationMs > 0 && positionMs < durationMs &&
        positionMs >= segment.startMs && positionMs < segment.endMs

private fun JSONObject.optionalLong(name: String): Long? =
    if (!has(name) || isNull(name)) null else (opt(name) as? Number)?.toLong()

internal fun parseTheIntroDb(body: String, durationMs: Long): List<SkipSegment> {
    val root = JSONObject(body)
    if (root.optLong("tvdb_id", 0) <= 0) return emptyList()
    val sourceDuration = root.optionalLong("duration_ms")
    return listOf("intro" to SkipKind.INTRO, "credits" to SkipKind.OUTRO, "recap" to SkipKind.RECAP)
        .flatMap { (name, kind) ->
            val array = root.optJSONArray(name) ?: return@flatMap emptyList()
            (0 until array.length()).mapNotNull { index ->
                val segment = array.optJSONObject(index) ?: return@mapNotNull null
                val start = segment.optionalLong("start_ms") ?: if (kind != SkipKind.OUTRO) 0L else return@mapNotNull null
                val end = segment.optionalLong("end_ms")
                if (end == null && kind != SkipKind.OUTRO) return@mapNotNull null
                normalizeSkipSegment(kind, start, end, durationMs, sourceDuration)
            }
        }
}

internal fun parseAniSkipHttpResponse(statusCode: Int, body: String?, durationMs: Long): List<SkipSegment> =
    if (statusCode !in 200..299 || body == null) emptyList() else parseAniSkip(body, durationMs)

internal fun parseAniSkip(body: String, durationMs: Long): List<SkipSegment> {
    val root = JSONObject(body)
    if (!root.optBoolean("found", false)) return emptyList()
    val results = root.optJSONArray("results") ?: return emptyList()
    return (0 until results.length()).mapNotNull { index ->
        val result = results.optJSONObject(index) ?: return@mapNotNull null
        val kind = when (result.optString("skipType")) {
            "op", "mixed-op" -> SkipKind.INTRO
            "ed", "mixed-ed" -> SkipKind.OUTRO
            "recap" -> SkipKind.RECAP
            else -> return@mapNotNull null
        }
        val interval = result.optJSONObject("interval") ?: return@mapNotNull null
        val start = interval.optDouble("startTime", Double.NaN)
        val end = interval.optDouble("endTime", Double.NaN)
        if (!start.isFinite() || !end.isFinite() || start < 0 || end < 0) return@mapNotNull null
        val sourceDuration = result.optDouble("episodeLength", 0.0).takeIf { it.isFinite() && it > 0 }?.let { (it * 1000).toLong() }
        normalizeSkipSegment(kind, (start * 1000).toLong(), (end * 1000).toLong(), durationMs, sourceDuration)
    }
}

internal fun parseIntroDb(body: String, durationMs: Long): List<SkipSegment> {
    val root = JSONObject(body)
    return listOf("intro" to SkipKind.INTRO, "outro" to SkipKind.OUTRO, "recap" to SkipKind.RECAP).mapNotNull { (name, kind) ->
        val segment = root.optJSONObject(name) ?: return@mapNotNull null
        val start = segment.optionalLong("start_ms") ?: return@mapNotNull null
        val end = segment.optionalLong("end_ms") ?: return@mapNotNull null
        normalizeSkipSegment(kind, start, end, durationMs)
    }
}
