package com.cinelab.ui.player

import java.net.URI

/** A session-only source; not written to the download or watch-history stores. */
internal data class SessionSubtitle(val id: Long, val uri: String, val label: String, val mimeType: String)

/** Stable IDs let a source be removed even when labels or URLs repeat. */
internal data class SessionSubtitleTracks(
    val tracks: List<SessionSubtitle> = emptyList(),
    val nextId: Long = 0,
) {
    fun add(uri: String, label: String, mimeType: String): SessionSubtitleTracks =
        copy(tracks = tracks + SessionSubtitle(nextId, uri, label, mimeType), nextId = nextId + 1)

    fun remove(id: Long): SessionSubtitleTracks = copy(tracks = tracks.filterNot { it.id == id })
}

/** Only explicit HTTP(S) URLs with a host and without embedded credentials are accepted. */
internal fun validSubtitleUrl(input: String): Boolean {
    val url = input.trim()
    if (url.isEmpty() || url.any { it.isISOControl() }) return false
    return try {
        val parsed = URI(url)
        (parsed.scheme.equals("http", ignoreCase = true) || parsed.scheme.equals("https", ignoreCase = true)) &&
            !parsed.host.isNullOrBlank() && parsed.rawUserInfo == null &&
            (parsed.port == -1 || parsed.port in 1..65535)
    } catch (_: IllegalArgumentException) {
        false
    } catch (_: java.net.URISyntaxException) {
        false
    }
}

/** A positive offset displays cues later; negative offsets advance them. */
internal object SubtitleTime {
    private fun addSaturated(value: Long, delta: Long): Long = when {
        delta > 0 && value > Long.MAX_VALUE - delta -> Long.MAX_VALUE
        delta < 0 && value < Long.MIN_VALUE - delta -> Long.MIN_VALUE
        else -> value + delta
    }

    fun cueTimeUs(sourceUs: Long, offsetUs: Long): Long = addSaturated(sourceUs, offsetUs).coerceAtLeast(0L)

    /** Source time needed for a seek to [playbackUs] with this offset. */
    fun sourceTimeForSeekUs(playbackUs: Long, offsetUs: Long): Long {
        val inverseOffset = if (offsetUs == Long.MIN_VALUE) Long.MAX_VALUE else -offsetUs
        return addSaturated(playbackUs, inverseOffset).coerceAtLeast(0L)
    }
}
