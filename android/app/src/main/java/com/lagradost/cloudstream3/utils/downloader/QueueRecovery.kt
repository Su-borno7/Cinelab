package com.lagradost.cloudstream3.utils.downloader

/** Keep queued order after recovered entries, remove duplicate IDs and skip active work. */
internal fun <T> mergeRecoveredQueue(
    recovered: List<T>,
    queued: List<T>,
    activeIds: Set<Int>,
    id: (T) -> Int,
): List<T> = (recovered + queued).filterNot { id(it) in activeIds }.distinctBy(id)

/** Atomically append only once even when multiple callers enqueue the same ID. */
internal fun <T> enqueueIfAbsent(
    queue: kotlinx.coroutines.flow.MutableStateFlow<Array<T>>,
    item: T,
    id: (T) -> Int,
): Boolean {
    while (true) {
        val current = queue.value
        if (current.any { id(it) == id(item) }) return false
        if (queue.compareAndSet(current, current + item)) return true
    }
}

/** Remove an ID atomically, reporting whether there was actually queued work. */
internal fun <T> removeQueued(
    queue: kotlinx.coroutines.flow.MutableStateFlow<Array<T>>,
    id: Int,
    getId: (T) -> Int,
    asArray: (List<T>) -> Array<T>,
): Boolean {
    while (true) {
        val current = queue.value
        if (current.none { getId(it) == id }) return false
        val next = asArray(current.filterNot { getId(it) == id })
        if (queue.compareAndSet(current, next)) return true
    }
}

/** Select cancellation under the same lock used for the queued-to-active transition. */
internal sealed interface CancellationTarget<out T> {
    data class Active<T>(val instance: T) : CancellationTarget<T>
    data object Queued : CancellationTarget<Nothing>
    data object Missing : CancellationTarget<Nothing>
}

internal fun <T> selectCancellation(
    lock: Any,
    findActive: () -> T?,
    removeQueued: () -> Boolean,
): CancellationTarget<T> = synchronized(lock) {
    val active = findActive()
    when {
        active != null -> CancellationTarget.Active(active)
        removeQueued() -> CancellationTarget.Queued
        else -> CancellationTarget.Missing
    }
}
