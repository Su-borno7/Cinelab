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
        val recorded = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong(id.toString(), -1L)
        return matches(recorded, info.fileLength, info.totalBytes)
    }

    fun clear(context: Context, id: Int) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(id.toString()).apply()
    }

    /** Only call after the downloader reports success and has closed the output. */
    fun record(context: Context, id: Int, info: DownloadedFileInfoResult?) {
        clear(context, id)
        if (info != null && info.fileLength > 0 && info.fileLength == info.totalBytes) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putLong(id.toString(), info.fileLength).apply()
        }
    }
}
