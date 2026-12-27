package com.cinelab.ui.player

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.annotation.OptIn
import androidx.media3.common.Format
import androidx.media3.common.util.UnstableApi
import androidx.media3.extractor.text.DefaultSubtitleParserFactory
import androidx.media3.extractor.text.Subtitle
import java.net.HttpURLConnection
import java.net.URL

private const val MAX_SUBTITLE_BYTES = 5 * 1024 * 1024

@OptIn(UnstableApi::class)
internal data class LoadedSessionSubtitle(val uri: String, val label: String, val mimeType: String, val subtitle: Subtitle)

/** Reads and parses once; no URL, credentials or document is stored beyond the player session. */
@OptIn(UnstableApi::class)
internal fun loadSessionSubtitle(context: Context, input: String): Result<LoadedSessionSubtitle> = runCatching {
    val uri = Uri.parse(input)
    val isWeb = uri.scheme.equals("http", true) || uri.scheme.equals("https", true)
    require(if (isWeb) validSubtitleUrl(input) else uri.scheme == "content") { "Invalid subtitle address" }
    var label = uri.lastPathSegment.orEmpty().substringAfterLast('/').ifBlank { "Subtitle" }
    val bytes = if (isWeb) {
        val connection = URL(input).openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = 10_000
            connection.readTimeout = 10_000
            connection.instanceFollowRedirects = true
            require(connection.responseCode in 200..299) { "Subtitle could not be downloaded" }
            connection.inputStream.use { readSubtitleBytes(it) }
        } finally {
            connection.disconnect()
        }
    } else {
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
            if (it.moveToFirst()) label = it.getString(0) ?: label
        }
        val inputStream = requireNotNull(context.contentResolver.openInputStream(uri)) { "Subtitle file could not be opened" }
        inputStream.use { readSubtitleBytes(it) }
    }
    val (mime, subtitle) = parseSessionSubtitle(bytes, uri.path ?: label, label)
    LoadedSessionSubtitle(input, label.take(80), mime, subtitle)
}

@OptIn(UnstableApi::class)
internal fun parseSessionSubtitle(bytes: ByteArray, sourcePath: String, label: String): Pair<String, Subtitle> {
    val path = sourcePath.lowercase()
    val textPrefix = bytes.toString(Charsets.UTF_8).trimStart('\uFEFF', ' ', '\n', '\r', '\t')
    val isVtt = textPrefix.startsWith("WEBVTT")
    val isSrt = Regex("(?m)^\\d{2}:\\d{2}:\\d{2},\\d{3}\\s*-->").containsMatchIn(textPrefix)
    val mime = when {
        isVtt || path.endsWith(".vtt") || label.lowercase().endsWith(".vtt") -> "text/vtt"
        isSrt || path.endsWith(".srt") || label.lowercase().endsWith(".srt") -> "application/x-subrip"
        else -> error("Choose an SRT or VTT subtitle")
    }
    val format = Format.Builder().setSampleMimeType(mime).build()
    val subtitle = DefaultSubtitleParserFactory().create(format).parseToLegacySubtitle(bytes, 0, bytes.size)
    require(subtitle.eventTimeCount > 0) { "No subtitle cues were found" }
    return mime to subtitle
}

@OptIn(UnstableApi::class)
internal fun sessionCuesAt(subtitle: Subtitle, positionUs: Long, offsetUs: Long): List<androidx.media3.common.text.Cue> =
    if (offsetUs > 0 && positionUs < offsetUs) emptyList()
    else subtitle.getCues(SubtitleTime.sourceTimeForSeekUs(positionUs, offsetUs))

private fun readSubtitleBytes(input: java.io.InputStream): ByteArray {
    val out = java.io.ByteArrayOutputStream()
    val buffer = ByteArray(8192)
    while (true) {
        val count = input.read(buffer)
        if (count < 0) break
        require(out.size() + count <= MAX_SUBTITLE_BYTES) { "Subtitle file is too large" }
        out.write(buffer, 0, count)
    }
    require(out.size() > 0) { "Subtitle file is empty" }
    return out.toByteArray()
}
