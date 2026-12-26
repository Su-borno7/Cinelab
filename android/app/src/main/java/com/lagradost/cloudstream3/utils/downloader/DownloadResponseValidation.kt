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

internal fun completeDownloadBytes(written: Long, total: Long?, pendingChunks: Int): Boolean =
    total != null && total > 0 && written == total && pendingChunks == 0
