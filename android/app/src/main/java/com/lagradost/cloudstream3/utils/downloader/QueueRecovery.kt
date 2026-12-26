package com.lagradost.cloudstream3.utils.downloader

/** Keep queued order after recovered entries, remove duplicate IDs and skip active work. */
internal fun <T> mergeRecoveredQueue(
    recovered: List<T>,
    queued: List<T>,
    activeIds: Set<Int>,
    id: (T) -> Int,
): List<T> = (recovered + queued).filterNot { id(it) in activeIds }.distinctBy(id)
