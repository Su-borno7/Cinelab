package com.lagradost.cloudstream3.utils.downloader

import android.content.Context
import com.lagradost.cloudstream3.utils.DOWNLOAD_EPISODE_CACHE
import com.lagradost.cloudstream3.utils.DOWNLOAD_HEADER_CACHE
import com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadHeaderCached
import com.lagradost.cloudstream3.utils.DataStore.getKey
import com.lagradost.cloudstream3.utils.DataStore.getKeys
import com.lagradost.cloudstream3.utils.DataStore.removeKey
import com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadEpisodeCached
import com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadedFileInfo
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/** Reserves an episode against new work and never deletes while its worker is running. */
internal suspend fun awaitDownloadQuiescence(timeoutMillis: Long, wait: suspend () -> Unit): Boolean =
    withTimeoutOrNull(timeoutMillis) { wait(); true } ?: false

internal object DownloadDeletionCoordinator {
    enum class Result { REMOVED, BUSY_OR_NOT_FINISHED, STOP_TIMEOUT, FAILED }

    suspend fun remove(context: Context, id: Int, finishedOnly: Boolean = false): Result = withContext(Dispatchers.IO) {
        val app = context.applicationContext
        val reservation = DownloadQueueManager.reserveDeletion(app, id, finishedOnly)
            ?: return@withContext Result.BUSY_OR_NOT_FINISHED
        try {
            if (reservation.wasQueued) DownloadQueueManager.markCanceledForDeletion(id)
            reservation.instance?.cancelDownload()
            val stopped = awaitDownloadQuiescence(30_000) {
                reservation.instance?.awaitSettled()
                VideoDownloadManager.currentDownloads.first { id !in it }
            }
            if (!stopped) return@withContext Result.STOP_TIMEOUT

            val fileInfo = app.getKey<DownloadedFileInfo>(VideoDownloadManager.KEY_DOWNLOAD_INFO, id.toString())
            if (fileInfo != null && !VideoDownloadManager.deleteFileAndUpdateSettings(app, id)) return@withContext Result.FAILED

            val retry = DownloadRetryStore.get(app, id)
            val episodeKeys = app.getKeys(DOWNLOAD_EPISODE_CACHE)
            val episodeRecords = episodeKeys.mapNotNull { key -> app.getKey<DownloadEpisodeCached>(key)?.let { key to it } }
            val parent = episodeRecords.firstOrNull { it.second.id == id }?.second?.parentId ?: retry?.parentId
                ?: app.getKey<DownloadHeaderCached>(DOWNLOAD_HEADER_CACHE, id.toString())?.id
            episodeRecords.filter { it.second.id == id }.forEach { app.removeKey(it.first) }
            // Never remove download headers: older Continue Watching entries may reference them.
            if (parent != null && episodeRecords.none { it.second.parentId == parent && it.second.id != id }) {
                DownloadRemovalStore.hide(app, parent)
            }
            app.removeKey(VideoDownloadManager.KEY_RESUME_PACKAGES, id.toString())
            app.removeKey(VideoDownloadManager.KEY_RESUME_IN_QUEUE, id.toString())
            DownloadRetryStore.remove(app, id)
            DownloadFailureStore.clear(id)
            VideoDownloadManager.downloadStatus.remove(id)
            Result.REMOVED
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (_: Exception) {
            Result.FAILED
        } finally {
            DownloadQueueManager.releaseDeletion(id)
        }
    }
}
