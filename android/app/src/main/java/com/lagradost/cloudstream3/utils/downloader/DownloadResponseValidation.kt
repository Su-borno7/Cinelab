package com.lagradost.cloudstream3.utils.downloader

/** Reject error bodies and range responses that would corrupt a resumed file. */
internal fun validDownloadResponse(code: Int, start: Long, contentRange: String?, contentType: String?,
                                   expectedTotal: Long? = null, contentEncoding: String? = null): Boolean {
    val type = contentType?.substringBefore(';')?.trim()?.lowercase()
    if (type in setOf("text/html", "application/json", "application/dash+xml",
            "application/vnd.apple.mpegurl", "application/x-mpegurl", "audio/mpegurl", "audio/x-mpegurl")) return false
    if (!contentEncoding.isNullOrBlank() && !contentEncoding.equals("identity", ignoreCase = true)) return false
    return when (code) {
        200 -> start == 0L
        206 -> {
            val match = Regex("bytes\\s+(\\d+)-(\\d+)/(\\d+|\\*)", RegexOption.IGNORE_CASE)
                .matchEntire(contentRange?.trim().orEmpty())
            val from = match?.groupValues?.get(1)?.toLongOrNull()
            val to = match?.groupValues?.get(2)?.toLongOrNull()
            val total = match?.groupValues?.get(3)?.toLongOrNull()
            from == start && to != null && to >= start &&
                (total == null || to < total) && (expectedTotal == null || total == expectedTotal)
        }
        else -> false
    }
}

/** Every chunk must finish normally; an unknown length is valid only after clean EOF. */
internal fun completeDownloadBytes(written: Long, total: Long?, pendingChunks: Int,
                                   completedChunks: Int = 1, totalChunks: Int = 1): Boolean =
    written > 0 && pendingChunks == 0 && totalChunks > 0 && completedChunks == totalChunks &&
        (total == null || total > 0 && written == total)

internal fun completeHlsSegments(written: Long, completed: Int, total: Int, pending: Int, eligible: Boolean): Boolean =
    eligible && written > 0 && total > 0 && completed == total && pending == 0

/** Force byte-stable HTTP transfers for range offsets and HEAD/GET comparisons. */
internal fun identityEncoding(headers: Map<String, String>): Map<String, String> =
    headers.filterKeys { !it.equals("Accept-Encoding", ignoreCase = true) } + ("Accept-Encoding" to "identity")

/** A file already at or past the remote length has no verifiable remaining range. */
internal fun canUseDownloadRanges(supportsRanges: Boolean, total: Long?, start: Long): Boolean =
    supportsRanges && total != null && total > 0 && start >= 0 && start < total
