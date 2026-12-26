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
                    _queue.collect { queue -> setKey(QUEUE_KEY, queue) }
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

            val newQueue = _queue.updateAndGet { localQueue ->
                mergeRecoveredQueue(resumeQueue, localQueue.toList(), activeIds) { it.id }.toTypedArray()
            }

            // Keep markers for active or unreadable entries. They are needed if
            // the process dies before that download finishes.
            setKey(QUEUE_KEY, newQueue)
            resumeQueue.forEach { removeKey(KEY_RESUME_IN_QUEUE, it.id.toString()) }

            // Preserve retry information for queues created by earlier versions.
            newQueue.forEach { obj ->
                DownloadRetryStore.save(appContext, obj)
                setQueueStatus(obj.id, VideoDownloadManager.DownloadType.IsPending)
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
        val first = queue.value.firstOrNull() ?: return null

        remove(first.id)

        val downloadInstance = VideoDownloadManager.EpisodeDownloadInstance(context, first)

        return downloadInstance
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
            findActive = { downloadInstances.value.find { it.downloadQueueWrapper.id == id } },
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
            synchronized(queueTransitionLock) { reorder(downloadQueueWrapper, newPosition) }
        }
    }

    enum class EnqueueResult { QUEUED, ALREADY_QUEUED, ALREADY_COMPLETE, START_FAILED, UNAVAILABLE }

    /** QUEUED means the queue accepted work and the service start was requested. */
    fun tryAddToQueue(context: Context, wrapper: DownloadQueueWrapper): EnqueueResult = synchronized(queueTransitionLock) {
        if (CloudStreamApp.context == null) return@synchronized EnqueueResult.UNAVAILABLE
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