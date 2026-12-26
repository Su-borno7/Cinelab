package com.lagradost.cloudstream3.utils.downloader

import android.content.Context
import android.util.Log
import androidx.core.content.ContextCompat
import com.lagradost.cloudstream3.CloudStreamApp
import com.lagradost.cloudstream3.CloudStreamApp.Companion.getKey
import com.lagradost.cloudstream3.CloudStreamApp.Companion.getKeys
import com.lagradost.cloudstream3.CloudStreamApp.Companion.removeKey
import com.lagradost.cloudstream3.CloudStreamApp.Companion.setKey
import com.lagradost.cloudstream3.MainActivity.Companion.lastError
import com.lagradost.cloudstream3.mvvm.safe
import com.lagradost.cloudstream3.plugins.PluginManager
import com.lagradost.cloudstream3.services.DownloadQueueService
import com.lagradost.cloudstream3.services.DownloadQueueService.Companion.downloadInstances
import com.lagradost.cloudstream3.utils.Coroutines.ioSafe
import com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadQueueWrapper
import com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager.KEY_RESUME_IN_QUEUE
import com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager.downloadStatus
import com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager.downloadStatusEvent
import com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager.getDownloadFileInfo
import com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager.getDownloadQueuePackage
import com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager.getDownloadResumePackage
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.getAndUpdate
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.flow.updateAndGet

// 1. Put a download on the queue
// 2. The queue manager starts a foreground service to handle the queue
// 3. The service starts work manager jobs to handle the downloads?
object DownloadQueueManager {
    private const val TAG = "DownloadQueueManager"
    const val QUEUE_KEY = "download_queue_key"
    private val persistenceRunning = java.util.concurrent.atomic.AtomicBoolean(false)
    private val recoveryRunning = java.util.concurrent.atomic.AtomicBoolean(false)
    internal val queueTransitionLock = Any()
    // Instances remain here until all their independently launched jobs finish.
    private val unsettled = mutableMapOf<Int, VideoDownloadManager.EpisodeDownloadInstance>()
    private val deleting = mutableSetOf<Int>()

    /** Flow of all active queued download, no active downloads.
     * This flow may see many changes, do not place expensive observers.
     * downloadInstances is the flow keeping track of active downloads.
     * @see com.lagradost.cloudstream3.services.DownloadQueueService.Companion.downloadInstances
     */
    private val _queue: MutableStateFlow<Array<DownloadQueueWrapper>> by lazy {
        /** Persistent queue */
        val currentValue = getKey<Array<DownloadQueueWrapper>>(QUEUE_KEY) ?: emptyArray()
        MutableStateFlow(currentValue)
    }

    val queue: StateFlow<Array<DownloadQueueWrapper>> by lazy { _queue }

    /** Start the queue, marks all queue objects as in progress.
     * Note that this may run twice without the service restarting
     * because MainActivity may be recreated. */
    fun init(context: Context) {
        val appContext = context.applicationContext
        if (persistenceRunning.compareAndSet(false, true)) {
            ioSafe {
                try {
                    _queue.collect { synchronized(queueTransitionLock) { setKey(QUEUE_KEY, _queue.value) } }
                } finally {
                    persistenceRunning.set(false)
                }
            }
        }
        if (!recoveryRunning.compareAndSet(false, true)) return
        ioSafe startQueue@{
          try {
            // Do not automatically start the queue if safe mode is activated.
            if (PluginManager.isSafeMode()) {
                // Prevent misleading UI
                VideoDownloadManager.cancelAllDownloadNotifications(appContext)
                return@startQueue
            }

            // Instances may be extracting links before currentDownloads is populated.
            // Never enqueue those a second time on activity recreation.
            val activeIds = VideoDownloadManager.currentDownloads.value +
                downloadInstances.value.map { it.downloadQueueWrapper.id }
            val resumeQueue = getPreResumeIds().filterNot { it in activeIds }
                .mapNotNull { id ->
                    getDownloadResumePackage(appContext, id)?.toWrapper()
                        ?: getDownloadQueuePackage(appContext, id)
                }

            val newQueue = synchronized(queueTransitionLock) {
                // Recovery may have read a marker before a concurrent deletion finished.
                // Revalidate both markers and active instances while holding the transition lock.
                val validMarkers = getPreResumeIds()
                val nowActive = activeIds + unsettled.keys + VideoDownloadManager.currentDownloads.value +
                    downloadInstances.value.map { it.downloadQueueWrapper.id }
                val merged = _queue.updateAndGet { localQueue ->
                    mergeRecoveredQueue(resumeQueue.filter { it.id in validMarkers }, localQueue.toList(), nowActive) { it.id }
                        .filterNot { it.id in deleting }.toTypedArray()
                }
                // Persist and prepare recovered entries inside the same transaction as deletion.
                setKey(QUEUE_KEY, merged)
                resumeQueue.filter { recovered -> merged.any { it.id == recovered.id } }
                    .forEach { removeKey(KEY_RESUME_IN_QUEUE, it.id.toString()) }
                merged.forEach { obj ->
                    DownloadRetryStore.save(appContext, obj)
                    setQueueStatus(obj.id, VideoDownloadManager.DownloadType.IsPending)
                }
                merged
            }

            if (newQueue.any()) {
                startQueueService(appContext)
            }
          } finally {
              recoveryRunning.set(false)
          }
        }
    }

    /** Downloads not yet started or in progress. */
    private fun getPreResumeIds(): Set<Int> {
        return getKeys(KEY_RESUME_IN_QUEUE)?.mapNotNull {
            it.substringAfter("$KEY_RESUME_IN_QUEUE/").toIntOrNull()
        }?.toSet()
            ?: emptySet()
    }

    /** Adds an object to the internal persistent queue. It does not re-add an existing item. @return true if successfully added  */
    private fun add(downloadQueueWrapper: DownloadQueueWrapper): Boolean {
        // Queue entries may contain signed URLs, headers and extractor data.
        // Never stringify them into logcat.
        Log.d(TAG, "Adding download to queue")
        if (downloadQueueWrapper.isCurrentlyDownloading()) return false
        return enqueueIfAbsent(_queue, downloadQueueWrapper) { it.id }
    }

    /** Removes all objects with the same id from the internal persistent queue */
    private fun remove(id: Int): Boolean {
        Log.d(TAG, "Download removed from the queue: $id")
        return removeQueued(_queue, id, { it.id }) { it.toTypedArray() }
    }

    /** Removes all items and returns the previous queue */
    private fun removeAll(): Array<DownloadQueueWrapper> {
        Log.d(TAG, "Removed everything from queue")
        return _queue.getAndUpdate {
            emptyArray()
        }
    }

    private fun reorder(downloadQueueWrapper: DownloadQueueWrapper, newPosition: Int) {
        _queue.update { localQueue ->
            val newIndex = newPosition.coerceIn(0, localQueue.size)
            val id = downloadQueueWrapper.id

            val newQueue = localQueue.filter { it.id != id }.toMutableList().apply {
                this.add(newIndex, downloadQueueWrapper)
            }.toTypedArray()

            newQueue
        }
    }

    /** Start a real download from the first item in the queue */
    fun popQueue(context: Context): VideoDownloadManager.EpisodeDownloadInstance? {
        val first = queue.value.firstOrNull { it.id !in deleting } ?: return null
        remove(first.id)
        return VideoDownloadManager.EpisodeDownloadInstance(context, first).also { unsettled[first.id] = it }
    }

    internal fun instanceSettled(instance: VideoDownloadManager.EpisodeDownloadInstance) {
        synchronized(queueTransitionLock) {
            val id = instance.downloadQueueWrapper.id
            if (unsettled[id] === instance) unsettled.remove(id)
        }
        forceRefreshQueue()
    }

    internal data class DeletionReservation(
        val instance: VideoDownloadManager.EpisodeDownloadInstance?,
        val wasQueued: Boolean,
    )

    internal fun reserveDeletion(context: Context, id: Int, finishedOnly: Boolean): DeletionReservation? = synchronized(queueTransitionLock) {
        if (id in deleting) return@synchronized null
        val active = unsettled[id] ?: downloadInstances.value.find { it.downloadQueueWrapper.id == id }
        val queued = queue.value.any { it.id == id }
        val running = VideoDownloadManager.currentDownloads.value.contains(id)
        if (finishedOnly && (active != null || queued || running ||
                !DownloadCompletion.isComplete(context, id, getDownloadFileInfo(context, id)))) return@synchronized null
        // An untracked running transfer cannot safely be removed.
        if (running && active == null) return@synchronized null
        deleting.add(id)
        DeletionReservation(active, if (queued) remove(id) else false)
    }

    internal fun markCanceledForDeletion(id: Int) {
        setQueueStatus(id, VideoDownloadManager.DownloadType.IsStopped)
    }

    internal fun releaseDeletion(id: Int) {
        synchronized(queueTransitionLock) { deleting.remove(id) }
        forceRefreshQueue()
    }

    /** Marks the item as in queue for the download button */
    private fun setQueueStatus(id: Int, status: VideoDownloadManager.DownloadType) {
        downloadStatusEvent.invoke(
            Pair(
                id,
                status
            )
        )
        downloadStatus[id] = status
    }

    private fun startQueueService(context: Context?): Boolean {
        if (context == null) return false
        if (DownloadQueueService.isRunning) return true
        return try {
            ContextCompat.startForegroundService(context, DownloadQueueService.getIntent(context))
            true
        } catch (e: Exception) {
            Log.w(TAG, "Unable to start download service: ${e.javaClass.simpleName}")
            false
        }
    }

    /** Cancels an active download or removes it from queue depending on where it is. */
    fun cancelDownload(id: Int) {
        Log.d(TAG, "Cancelling download: $id")
        // Service publishes its instance under this same lock. Removing queued
        // work synchronously prevents it being popped after cancellation.
        var queuedWrapper: DownloadQueueWrapper? = null
        val target = selectCancellation(queueTransitionLock,
            findActive = { unsettled[id] ?: downloadInstances.value.find { it.downloadQueueWrapper.id == id } },
            removeQueued = {
                queuedWrapper = queue.value.firstOrNull { it.id == id }
                remove(id)
            })
        val retained = when (target) {
            is CancellationTarget.Active -> target.instance.downloadQueueWrapper
            CancellationTarget.Queued -> queuedWrapper
            CancellationTarget.Missing -> null
        }
        val context = CloudStreamApp.context
        if (context != null && retained != null) DownloadRetryStore.save(context, retained)
        when (target) {
            is CancellationTarget.Active -> target.instance.cancelDownload()
            CancellationTarget.Queued -> setQueueStatus(id, VideoDownloadManager.DownloadType.IsStopped)
            CancellationTarget.Missing -> Unit
        }
    }

    /** Removes all queued items */
    fun removeAllFromQueue() {
        synchronized(queueTransitionLock) { removeAll() }.forEach { wrapper ->
            setQueueStatus(wrapper.id, VideoDownloadManager.DownloadType.IsStopped)
        }
    }

    /** Removes all objects with the same id from the internal persistent queue  */
    fun removeFromQueue(id: Int) {
        val removed = synchronized(queueTransitionLock) { remove(id) }
        if (removed) setQueueStatus(id, VideoDownloadManager.DownloadType.IsStopped)
    }

    /** Will move the download queue wrapper to a new position in the queue.
     * If the item does not exist it will also insert it. */
    fun reorderItem(downloadQueueWrapper: DownloadQueueWrapper, newPosition: Int) {
        ioSafe {
            synchronized(queueTransitionLock) {
                if (downloadQueueWrapper.id !in deleting) reorder(downloadQueueWrapper, newPosition)
            }
        }
    }

    enum class EnqueueResult { QUEUED, ALREADY_QUEUED, ALREADY_COMPLETE, START_FAILED, UNAVAILABLE }

    /** QUEUED means the queue accepted work and the service start was requested. */
    fun tryAddToQueue(context: Context, wrapper: DownloadQueueWrapper): EnqueueResult = synchronized(queueTransitionLock) {
        if (CloudStreamApp.context == null || wrapper.id in deleting) return@synchronized EnqueueResult.UNAVAILABLE
        if (wrapper.id in unsettled || VideoDownloadManager.currentDownloads.value.contains(wrapper.id)) return@synchronized EnqueueResult.ALREADY_QUEUED
        val info = getDownloadFileInfo(context, wrapper.id)
        if (DownloadCompletion.isComplete(context, wrapper.id, info)) return@synchronized EnqueueResult.ALREADY_COMPLETE
        if (!add(wrapper)) {
            // Retry a previous service-start failure without adding a duplicate.
            return@synchronized if (startQueueService(context.applicationContext)) EnqueueResult.ALREADY_QUEUED else EnqueueResult.START_FAILED
        }
        // Keep the original wrapper for an explicit retry even when the
        // downloader clears its automatic-resume package on Stop.
        if (!DownloadRetryStore.save(context.applicationContext, wrapper)) {
            remove(wrapper.id)
            return@synchronized EnqueueResult.UNAVAILABLE
        }
        DownloadFailureStore.clear(wrapper.id)
        DownloadRemovalStore.unhide(context.applicationContext, wrapper.parentId)
        setQueueStatus(wrapper.id, VideoDownloadManager.DownloadType.IsPending)
        if (startQueueService(context.applicationContext)) EnqueueResult.QUEUED else EnqueueResult.START_FAILED
    }

    /** Returns retained retry metadata; fetching it never starts a transfer. */
    fun getRetryWrapper(context: Context, id: Int): DownloadQueueWrapper? =
        DownloadRetryStore.get(context.applicationContext, id)
            ?: getDownloadResumePackage(context.applicationContext, id)?.toWrapper()

    /** Existing entry point for the legacy UI. */
    fun addToQueue(downloadQueueWrapper: DownloadQueueWrapper) = safe {
        val context = CloudStreamApp.context ?: return@safe
        tryAddToQueue(context, downloadQueueWrapper)
    }


    /** Refreshes the queue flow with the same value, but copied.
     * Good to run if the downloads are affected by some outside value change. */
    fun forceRefreshQueue() {
        _queue.update { localQueue ->
            localQueue.copyOf()
        }
    }
}