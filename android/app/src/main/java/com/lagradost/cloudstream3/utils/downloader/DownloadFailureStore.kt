package com.lagradost.cloudstream3.utils.downloader

import android.util.Log
import java.util.concurrent.ConcurrentHashMap

/** Messages are generated locally; arbitrary provider text, URLs and headers are never persisted. */
internal object DownloadFailureStore {
    private val failures = ConcurrentHashMap<Int, String>()
    fun put(id: Int, message: String) { failures[id] = message; Log.w("CinelabDownload", "id=$id: $message") }
    fun get(id: Int): String? = failures[id]
    fun clear(id: Int) { failures.remove(id) }
}

/** Keep our own detailed integrity diagnostics, otherwise expose only the exception class. */
internal fun describeDownloadFailure(stage: String, error: Throwable): String {
    val safe = error.message?.takeIf {
        it.matches(Regex("Incomplete transfer: written=[0-9]+, expected=(unknown|[0-9]+), chunks=[0-9]+/[0-9]+, pending=[0-9]+")) ||
            it.matches(Regex("HLS playlist is incomplete or unsupported: segments=[0-9]+/[0-9]+, pending=[0-9]+")) ||
            it == "Finished file could not be confirmed" ||
            it == "Finished HLS file could not be confirmed" ||
            it == "HLS output has no readable video track" ||
            it.matches(Regex("Unexpected download response: HTTP [0-9]+, range start [0-9]+")) ||
            it.matches(Regex("Short transfer: received=[0-9]+, expected=[0-9]+"))
    }
    return "$stage: ${error.javaClass.simpleName}" + (safe?.let { " — $it" } ?: "")
}

internal fun recordDownloadFailure(id: Int?, stage: String, error: Throwable) {
    if (id != null) DownloadFailureStore.put(id, describeDownloadFailure(stage, error))
}
