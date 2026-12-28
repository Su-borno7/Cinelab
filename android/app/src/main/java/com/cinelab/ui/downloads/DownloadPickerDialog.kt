package com.cinelab.ui.downloads

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.graphics.Color
import com.cinelab.ui.components.liquidGlass
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.lagradost.cloudstream3.utils.ExtractorLink
import com.lagradost.cloudstream3.utils.downloader.DownloadQueueManager
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
internal fun DownloadPickerDialog(provider: String, url: String, initialEpisodeUrl: String? = null,
                                  onStarted: (String) -> Unit, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var title by remember { mutableStateOf<DownloadPickerBackend.Title?>(null) }
    var target by remember { mutableStateOf<DownloadPickerBackend.Target?>(null) }
    var sources by remember { mutableStateOf<List<ExtractorLink>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    var selected by remember { mutableStateOf<Int?>(null) }
    var submitting by remember { mutableStateOf(false) }
    var retryTitle by remember { mutableIntStateOf(0) }
    var retrySources by remember { mutableIntStateOf(0) }

    LaunchedEffect(provider, url, retryTitle) {
        loading = true; error = null; title = null; target = null
        try {
            when (val result = withContext(Dispatchers.IO) { DownloadPickerBackend.load(provider, url) }) {
                is DownloadPickerBackend.LoadResult.Ready -> {
                    title = result.title
                    target = if (initialEpisodeUrl != null) {
                        result.title.targets.firstOrNull { it.item.episode.data == initialEpisodeUrl }
                    } else result.title.targets.singleOrNull()
                }
                DownloadPickerBackend.LoadResult.MissingProvider -> error = "Provider is not available. Enable its extension and try again."
                DownloadPickerBackend.LoadResult.Failed -> error = "Could not load download information. Try again."
                DownloadPickerBackend.LoadResult.Empty -> error = "No downloadable movies or episodes were found."
            }
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { error = "Could not load download information. Try again." }
        finally { loading = false }
    }
    LaunchedEffect(title, target, retrySources) {
        val currentTitle = title ?: return@LaunchedEffect
        val currentTarget = target ?: return@LaunchedEffect
        loading = true; error = null; sources = emptyList(); selected = null; message = null
        try {
            val result = withContext(Dispatchers.IO) { DownloadPickerBackend.sources(currentTitle, currentTarget) }
            sources = result.links
            if (sources.isEmpty()) error = if (result.succeeded) "No sources were found for this selection. Try again later."
                else "Could not load sources. Check your connection or provider and try again."
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { error = "Could not load sources. Try again." }
        finally { loading = false }
    }

    AlertDialog(
        onDismissRequest = { if (!submitting) onDismiss() },
        modifier = Modifier.liquidGlass(RoundedCornerShape(24.dp), panel = true),
        containerColor = Color.Transparent, titleContentColor = Color.White, textContentColor = Color.White,
        title = { Text(if (target == null && title != null) "Choose an episode" else "Download source") },
        text = {
            Column {
                if (loading) LinearProgressIndicator(Modifier.fillMaxWidth())
                error?.let { Text(it) }
                message?.let { Text(it) }
                if (error != null) {
                    TextButton(colors = ButtonDefaults.textButtonColors(contentColor = Color.White), onClick = { if (title == null) retryTitle++ else retrySources++ }) { Text("Try again") }
                }
                val currentTarget = target
                if (currentTarget == null) {
                    val targets = title?.targets.orEmpty()
                    LazyColumn(Modifier.heightIn(max = 360.dp)) {
                        itemsIndexed(targets) { _, item ->
                            Text(item.label, Modifier.fillMaxWidth().clickable { target = item }.padding(vertical = 12.dp))
                        }
                    }
                } else {
                    Text(currentTarget.label)
                    if ((title?.targets?.size ?: 0) > 1) {
                        TextButton(colors = ButtonDefaults.textButtonColors(contentColor = Color.White), onClick = { target = null; sources = emptyList(); error = null; selected = null }) { Text("Change episode") }
                    }
                    Text("Direct MP4 and finite transport-stream HLS are supported. Some HLS playlists (including live or fragmented streams) cannot be confirmed for offline playback. DASH and external subtitles are not supported.")
                    LazyColumn(Modifier.heightIn(max = 320.dp)) {
                        itemsIndexed(sources) { index, link ->
                            val policy = DownloadSourcePolicy.check(link)
                            val enabled = DownloadSourcePolicy.isSelectable(policy)
                            Row(Modifier.fillMaxWidth().then(if (enabled) Modifier.clickable { selected = index } else Modifier).padding(vertical = 6.dp)) {
                                RadioButton(selected = selected == index, onClick = if (enabled) ({ selected = index }) else null, enabled = enabled,
                                    colors = RadioButtonDefaults.colors(selectedColor = Color(0xFFE50914), unselectedColor = Color.LightGray))
                                Column(Modifier.padding(start = 8.dp)) {
                                    Text("${link.name} · ${if (link.quality > 0) "${link.quality}p" else "Unknown quality"}")
                                    Text(policy.message, style = MaterialTheme.typography.bodySmall)
                                }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            Button(colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFE50914), contentColor = Color.White),
                enabled = !loading && !submitting && selected != null && target != null, onClick = {
                val chosen = selected?.let { sources.getOrNull(it) }
                val chosenTarget = target
                if (chosen != null && chosenTarget != null) scope.launch {
                    submitting = true
                    message = try {
                        when (val result = withContext(Dispatchers.IO) { DownloadPickerBackend.submit(context, chosenTarget, chosen) }) {
                            is DownloadPickerBackend.SubmitResult.Unsupported -> result.reason
                            is DownloadPickerBackend.SubmitResult.Queue -> {
                                val confirmation = downloadEnqueueConfirmation(result.result)
                                if (confirmation != null) {
                                    onStarted(confirmation)
                                    return@launch
                                }
                                when (result.result) {
                                    DownloadQueueManager.EnqueueResult.START_FAILED -> "Saved in queue, but the download service could not start. Try again while the app is open."
                                    else -> "The download service is unavailable. Try again."
                                }
                            }
                        }
                    } catch (e: CancellationException) { throw e }
                    catch (_: Exception) { "Could not add this download. Try again." }
                    finally { submitting = false }
                }
            }) { Text("Download") }
        },
        dismissButton = { TextButton(onClick = onDismiss, enabled = !submitting, colors = ButtonDefaults.textButtonColors(contentColor = Color.White)) { Text("Close") } },
    )
}

internal fun downloadEnqueueConfirmation(result: DownloadQueueManager.EnqueueResult): String? = when (result) {
    DownloadQueueManager.EnqueueResult.QUEUED -> "Download started — check Downloads."
    DownloadQueueManager.EnqueueResult.ALREADY_QUEUED -> "Already queued — check Downloads."
    DownloadQueueManager.EnqueueResult.ALREADY_COMPLETE -> "Already downloaded — check Downloads."
    DownloadQueueManager.EnqueueResult.START_FAILED, DownloadQueueManager.EnqueueResult.UNAVAILABLE -> null
}
