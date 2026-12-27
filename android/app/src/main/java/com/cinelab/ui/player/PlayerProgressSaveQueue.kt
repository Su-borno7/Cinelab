package com.cinelab.ui.player

import android.content.Context
import com.cinelab.ui.bridge.CinelabBridge
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch

internal data class PlayerProgressSnapshot(
    val providerUrl: String,
    val providerName: String,
    val title: String,
    val posterUrl: String?,
    val isEpisode: Boolean,
    val parentUrl: String,
    val positionMs: Long,
    val durationMs: Long,
)

/** One app-scoped worker keeps periodic and final saves in submission order. */
internal class PlayerProgressSaveQueue<T>(
    dispatcher: CoroutineDispatcher,
    private val save: (T) -> Unit,
) {
    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val queue = Channel<T>(Channel.UNLIMITED)
    init {
        scope.launch {
            for (snapshot in queue) {
                try { save(snapshot) } catch (_: Exception) { /* Best-effort, keep worker alive. */ }
            }
        }
    }
    fun submit(snapshot: T) { queue.trySend(snapshot) }
}

/** Uses the application context only; survives player composition disposal. */
internal object PlayerProgressSaver {
    private sealed interface Request {
        data class Save(val context: Context, val snapshot: PlayerProgressSnapshot) : Request
        data class Barrier(val completion: CompletableDeferred<Unit>) : Request
    }
    private val queue = PlayerProgressSaveQueue<Request>(Dispatchers.IO) { request ->
        when (request) {
            is Request.Barrier -> request.completion.complete(Unit)
            is Request.Save -> {
                val (context, snapshot) = request
                if (CinelabBridge.getPref(context, "remember_pos", true)) {
                    CinelabBridge.saveWatchProgress(
                        providerUrl = snapshot.providerUrl,
                        providerName = snapshot.providerName,
                        title = snapshot.title,
                        posterUrl = snapshot.posterUrl,
                        typeLabel = if (snapshot.isEpisode) "Series" else "Movie",
                        positionMs = snapshot.positionMs,
                        durationMs = snapshot.durationMs,
                        parentUrl = snapshot.parentUrl,
                        isEpisode = snapshot.isEpisode,
                    )
                }
            }
        }
    }
    fun submit(context: Context, snapshot: PlayerProgressSnapshot) {
        queue.submit(Request.Save(context.applicationContext, snapshot))
    }
    suspend fun awaitPendingSaves() {
        val completion = CompletableDeferred<Unit>()
        queue.submit(Request.Barrier(completion))
        completion.await()
    }
}
