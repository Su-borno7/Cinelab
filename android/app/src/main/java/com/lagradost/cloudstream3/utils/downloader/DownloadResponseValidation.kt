package com.lagradost.cloudstream3.utils.downloader

/** Reject error bodies and range responses that would corrupt a resumed file. */
internal fun validDownloadResponse(code: Int, start: Long, contentRange: String?, contentType: String?): Boolean {
    val type = contentType?.substringBefore(';')?.trim()?.lowercase()
    if (type == "text/html" || type == "application/json") return false
    return when (code) {
        200 -> start == 0L
        206 -> {
            val range = contentRange?.trim()?.substringBefore('/')
            val startText = range?.substringAfter(' ', "")?.substringBefore('-')
            range?.startsWith("bytes ", ignoreCase = true) == true && startText?.toLongOrNull() == start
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
