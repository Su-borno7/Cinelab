package com.lagradost.cloudstream3.utils.downloader

/** Cancellation is a terminal outcome distinct from a failed transfer. */
internal fun shouldMarkDownloadFailed(completed: Boolean, cancelled: Boolean): Boolean =
    !completed && !cancelled
