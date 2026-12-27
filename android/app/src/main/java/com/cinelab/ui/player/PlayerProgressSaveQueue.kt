package com.cinelab.ui.player

import android.content.Context
import com.cinelab.ui.bridge.CinelabBridge
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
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
    private data class Request(val context: Context, val snapshot: PlayerProgressSnapshot)
    private val queue = PlayerProgressSaveQueue<Request>(Dispatchers.IO) { (context, snapshot) ->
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
    fun submit(context: Context, snapshot: PlayerProgressSnapshot) {
        queue.submit(Request(context.applicationContext, snapshot))
    }
}
