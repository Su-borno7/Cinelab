package com.lagradost.cloudstream3.utils.downloader

import android.content.Context
import com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadedFileInfoResult

/** A length alone cannot distinguish an interrupted transfer from a successful one. */
internal object DownloadCompletion {
    private const val PREFS = "cinelab_download_completion"

    internal fun matches(recordedLength: Long?, actualLength: Long, expectedLength: Long): Boolean =
        recordedLength != null && recordedLength > 0 &&
            actualLength == recordedLength && expectedLength == recordedLength

    fun isComplete(context: Context, id: Int, info: DownloadedFileInfoResult?): Boolean {
        if (info == null) return false
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val recorded = prefs.getLong(id.toString(), -1L)
        val recordedUri = prefs.getString("$id:uri", null)
        return recordedUri == info.path.toString() && matches(recorded, info.fileLength, info.totalBytes)
    }

    fun playableUri(context: Context, id: Int, info: DownloadedFileInfoResult?): android.net.Uri? {
        if (!isComplete(context, id, info)) return null
        return info?.path?.takeIf { it.scheme == "file" || it.scheme == "content" }
    }

    fun clear(context: Context, id: Int) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(id.toString()).remove("$id:uri").apply()
    }

    /** Only call after the downloader reports success and has closed the output. */
    fun record(context: Context, id: Int, info: DownloadedFileInfoResult?) {
        clear(context, id)
        if (info != null && info.fileLength > 0 && info.fileLength == info.totalBytes) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putLong(id.toString(), info.fileLength).putString("$id:uri", info.path.toString()).apply()
        }
    }
}
