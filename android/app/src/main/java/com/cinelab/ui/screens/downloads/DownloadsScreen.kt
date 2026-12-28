package com.cinelab.ui.screens.downloads

import com.cinelab.ui.theme.CinelabIcons

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavHostController
import com.cinelab.ui.bridge.CinelabBridge
import com.cinelab.ui.navigation.CinelabDestination
import com.cinelab.ui.components.*
import com.cinelab.ui.theme.CinelabThemeDefaults
import com.cinelab.ui.theme.LocalCinelabColors
import com.cinelab.ui.theme.LocalSnackbarHost
import androidx.compose.ui.platform.LocalContext
import com.lagradost.cloudstream3.services.DownloadQueueService
import com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadQueueWrapper
import com.lagradost.cloudstream3.utils.downloader.DownloadDeletionCoordinator
import com.lagradost.cloudstream3.utils.downloader.DownloadFailureStore
import com.lagradost.cloudstream3.utils.downloader.DownloadRetryStore
import com.lagradost.cloudstream3.utils.downloader.DownloadQueueManager
import com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager
import kotlinx.coroutines.launch

/**
 * Downloads screen matching the desktop's #screen-downloads:
 * - Header with "Open folder" and "Clear finished" actions
 * - Download rows with progress bars, status pills, and actions
 * - Empty state when no downloads
 */
@Composable
fun DownloadsScreen(navController: NavHostController) {
    val colors = LocalCinelabColors.current
    val context = LocalContext.current
    val savedDownloads = remember { mutableStateListOf<DownloadItem>() }
    val retainedRetries = remember { mutableStateListOf<DownloadItem>() }
    val seenQueue = remember { mutableStateMapOf<String, DownloadItem>() }
    val statuses = remember { mutableStateMapOf<String, VideoDownloadManager.DownloadType>() }
    val progress = remember { mutableStateMapOf<String, Pair<Long, Long>>() }
    val queue by DownloadQueueManager.queue.collectAsState()
    val instances by DownloadQueueService.downloadInstances.collectAsState()
    val scope = rememberCoroutineScope()
    val snackbar = LocalSnackbarHost.current
    var removeCandidate by remember { mutableStateOf<DownloadItem?>(null) }
    var clearConfirmation by remember { mutableStateOf(false) }
    var operationRunning by remember { mutableStateOf(false) }
    var cancelCandidate by remember { mutableStateOf<DownloadItem?>(null) }
    var statusRevision by remember { mutableIntStateOf(0) }
    var isLoading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf(false) }
    var retryKey by remember { mutableIntStateOf(0) }

    // Downloader callbacks can arrive on IO threads: move snapshot updates to Main.
    DisposableEffect(scope) {
        val onStatus: (Pair<Int, VideoDownloadManager.DownloadType>) -> Unit = { (id, status) ->
            scope.launch {
                val key = id.toString()
                if (statuses[key] != status) {
                    statuses[key] = status
                    statusRevision++
                }
            }
        }
        val onProgress: (Triple<Int, Long, Long>) -> Unit = { (id, bytes, total) ->
            scope.launch { progress[id.toString()] = bytes to total }
        }
        VideoDownloadManager.downloadStatusEvent += onStatus
        VideoDownloadManager.downloadProgressEvent += onProgress
        onDispose {
            VideoDownloadManager.downloadStatusEvent -= onStatus
            VideoDownloadManager.downloadProgressEvent -= onProgress
        }
    }

    // Retain display-only details for rows that leave the active queue while this
    // screen is open. Do not retain extractor URLs or request headers here.
    LaunchedEffect(queue, instances) {
        (queue.asList() + instances.map { it.downloadQueueWrapper }).forEach { wrapper ->
            seenQueue[wrapper.id.toString()] = wrapper.toDisplayItem()
        }
    }

    // Headers and verified completion are stored on disk; refresh when the
    // queue or terminal status changes, not on every progress event.
    LaunchedEffect(retryKey, statusRevision, queue, instances) {
        if (savedDownloads.isEmpty()) isLoading = true
        loadError = false
        try {
            val (stored, retryRows) = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                CinelabBridge.loadDownloads(context) to DownloadRetryStore.all(context).map { it.toDisplayItem() }
            }
            retainedRetries.clear()
            retainedRetries.addAll(retryRows)
            savedDownloads.clear()
            savedDownloads.addAll(stored.map { info ->
                DownloadItem(
                    id = info.id,
                    name = info.name,
                    sizeText = info.apiName,
                    isVerifiedComplete = info.isVerifiedComplete,
                    status = when (info.statusText.lowercase()) {
                        "done", "downloaded" -> DownloadStatus.DONE
                        "queued" -> DownloadStatus.QUEUED
                        "downloading" -> DownloadStatus.DOWNLOADING
                        "paused" -> DownloadStatus.INTERRUPTED
                        "failed" -> DownloadStatus.ERROR
                        "stopped" -> DownloadStatus.CANCELLED
                        else -> DownloadStatus.UNKNOWN
                    },
                )
            })
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.w("DownloadsScreen", "Load failed: ${e.javaClass.simpleName}")
            loadError = true
        } finally {
            isLoading = false
        }
    }

    val queuedIds = queue.map { it.id.toString() }.toSet()
    val activeIds = instances.map { it.downloadQueueWrapper.id.toString() }.toSet()
    val wrappers = queue.asList() + instances.map { it.downloadQueueWrapper }
    val titleOnlyIds = wrappers.filter { it.parentId != it.id }.map { it.parentId.toString() }.toSet()
    val rows = linkedMapOf<String, DownloadItem>()
    savedDownloads.filterNot { it.id in titleOnlyIds && it.status == DownloadStatus.UNKNOWN && !it.isVerifiedComplete }
        .forEach { rows[it.id] = it }
    retainedRetries.forEach { rows.putIfAbsent(it.id, it) }
    seenQueue.forEach { (id, item) -> rows.putIfAbsent(id, item) }
    wrappers.forEach { wrapper -> rows.putIfAbsent(wrapper.id.toString(), wrapper.toDisplayItem()) }
    val downloads = rows.values.map { item ->
        val id = item.id
        val event = statuses[id] ?: id.toIntOrNull()?.let { VideoDownloadManager.downloadStatus[it] }
        val currentStatus = when {
            id in queuedIds -> DownloadStatus.QUEUED
            id in activeIds && event == VideoDownloadManager.DownloadType.IsPending -> DownloadStatus.QUEUED
            id in activeIds && event == VideoDownloadManager.DownloadType.IsPaused -> DownloadStatus.INTERRUPTED
            id in activeIds && event == VideoDownloadManager.DownloadType.IsFailed -> DownloadStatus.ERROR
            id in activeIds && event == VideoDownloadManager.DownloadType.IsStopped -> DownloadStatus.CANCELLED
            id in activeIds -> DownloadStatus.DOWNLOADING
            item.isVerifiedComplete -> DownloadStatus.DONE
            event == VideoDownloadManager.DownloadType.IsFailed -> DownloadStatus.ERROR
            event == VideoDownloadManager.DownloadType.IsStopped -> DownloadStatus.CANCELLED
            event == VideoDownloadManager.DownloadType.IsPaused -> DownloadStatus.INTERRUPTED
            else -> item.status
        }
        val bytes = progress[id]
        val fraction = bytes?.let { downloadProgressFraction(it.first, it.second) } ?: -1f
        item.copy(status = currentStatus, progress = fraction,
            errorMessage = if (currentStatus == DownloadStatus.ERROR) id.toIntOrNull()?.let { DownloadFailureStore.get(it) } else null)
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.background),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        // Header
        item(key = "header") {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.Bottom,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column {
                    Text(
                        text = "Downloads",
                        fontSize = 26.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = colors.text,
                        letterSpacing = (-0.3).sp,
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "Live queue and offline downloads",
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.textFaint,
                        letterSpacing = 1.6.sp,
                    )
                }
                DownloadAction("Clear finished", enabled = !operationRunning && downloads.any { it.status == DownloadStatus.DONE }) { clearConfirmation = true }
            }
        }

        // Download items
        if (downloads.isNotEmpty()) {
            items(downloads, key = { it.id }) { item ->
                DownloadRow(item = item, onPlay = {
                    item.id.toIntOrNull()?.let { navController.navigate(CinelabDestination.OfflinePlayer.createRoute(it, item.name)) }
                }, onCancel = if (item.id in queuedIds || item.id in activeIds) ({ cancelCandidate = item }) else null,
                    onRetry = if (!operationRunning && item.status in setOf(DownloadStatus.ERROR, DownloadStatus.CANCELLED, DownloadStatus.UNKNOWN) && retainedRetries.any { it.id == item.id } && item.id !in activeIds && item.id !in queuedIds) ({
                        scope.launch {
                            operationRunning = true
                            try {
                                val result = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                                    val id = item.id.toIntOrNull()
                                    val wrapper = id?.let { DownloadQueueManager.getRetryWrapper(context, it) }
                                    if (wrapper == null) null else DownloadQueueManager.tryAddToQueue(context, wrapper)
                                }
                                snackbar.showSnackbar(when (result) {
                                    DownloadQueueManager.EnqueueResult.QUEUED -> "Download queued."
                                    DownloadQueueManager.EnqueueResult.ALREADY_QUEUED -> "Download is already active or still stopping."
                                    DownloadQueueManager.EnqueueResult.ALREADY_COMPLETE -> "Download is already complete."
                                    else -> "Could not retry. Choose a source again on the detail page."
                                })
                            } catch (e: kotlinx.coroutines.CancellationException) { throw e }
                            catch (_: Exception) { snackbar.showSnackbar("Could not retry download.") }
                            finally { operationRunning = false; retryKey++ }
                        }
                    }) else null,
                    onRemove = if (!operationRunning) ({ removeCandidate = item }) else null)
            }
        }

        // Empty state
        if (isLoading) {
            item(key = "loading") { LinearProgressIndicator(modifier = Modifier.fillMaxWidth()) }
        } else if (loadError) {
            item(key = "error") {
                EmptyState(title = "Unable to load downloads", description = "Please try again.",
                    ctaText = "Retry", onCta = { retryKey++ })
            }
        } else if (downloads.isEmpty()) {
            item(key = "empty") {
                EmptyState(
                    title = "No downloads yet",
                    description = "Choose a source from a title's detail page to start a download.",
                )
            }
        }
    }

    suspend fun removeItems(items: List<DownloadItem>, finishedOnly: Boolean) {
        operationRunning = true
        var removed = 0
        try {
            for (item in items) {
                val id = item.id.toIntOrNull() ?: continue
                if (DownloadDeletionCoordinator.remove(context, id, finishedOnly) == DownloadDeletionCoordinator.Result.REMOVED) {
                    removed++
                    seenQueue.remove(item.id)
                    statuses.remove(item.id)
                    progress.remove(item.id)
                }
            }
            retryKey++
            snackbar.showSnackbar(if (removed == items.size) "Removed $removed download(s)." else "Removed $removed of ${items.size}. Others are busy, not finished, or could not be removed.")
        } finally { operationRunning = false }
    }
    removeCandidate?.let { item ->
        AlertDialog(onDismissRequest = { removeCandidate = null }, title = { Text("Remove download?") },
            text = { Text("Remove ${item.name} and its downloaded files? An active transfer will be stopped first.") },
            confirmButton = { TextButton(onClick = { removeCandidate = null; scope.launch { removeItems(listOf(item), false) } }) { Text("Remove") } },
            dismissButton = { TextButton(onClick = { removeCandidate = null }) { Text("Keep") } })
    }
    if (clearConfirmation) {
        AlertDialog(onDismissRequest = { clearConfirmation = false }, title = { Text("Clear finished downloads?") },
            text = { Text("Remove finished downloads and their files? Active and failed downloads will remain.") },
            confirmButton = { TextButton(onClick = {
                clearConfirmation = false
                val finished = downloads.filter { it.status == DownloadStatus.DONE }
                scope.launch { removeItems(finished, true) }
            }) { Text("Clear finished") } },
            dismissButton = { TextButton(onClick = { clearConfirmation = false }) { Text("Keep") } })
    }

    cancelCandidate?.let { item ->
        AlertDialog(
            onDismissRequest = { cancelCandidate = null },
            title = { Text("Cancel download?") },
            text = { Text("Cancel ${item.name}? Partial downloaded data may be deleted.") },
            confirmButton = {
                TextButton(onClick = {
                    cancelCandidate = null
                    scope.launch {
                        val id = item.id.toIntOrNull()
                        val exists = id != null && (DownloadQueueManager.queue.value.any { it.id == id } ||
                            DownloadQueueService.downloadInstances.value.any { it.downloadQueueWrapper.id == id })
                        if (id == null || !exists) snackbar.showSnackbar("That download is no longer active.")
                        else try {
                            kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { DownloadQueueManager.cancelDownload(id) }
                            snackbar.showSnackbar("Cancellation requested.")
                        } catch (e: kotlinx.coroutines.CancellationException) { throw e }
                        catch (_: Exception) { snackbar.showSnackbar("Could not request cancellation. Try again.") }
                    }
                }) { Text("Cancel download") }
            },
            dismissButton = { TextButton(onClick = { cancelCandidate = null }) { Text("Keep download") } },
        )
    }
}

@Composable
private fun DownloadRow(
    item: DownloadItem,
    onPlay: () -> Unit,
    onCancel: (() -> Unit)?,
    onRetry: (() -> Unit)?,
    onRemove: (() -> Unit)?,
) {
    val colors = LocalCinelabColors.current
    val shape = RoundedCornerShape(CinelabThemeDefaults.cornerRadius)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.surface)
            .border(1.dp, colors.borderSoft, shape)
            .padding(14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
        // Icon
        Box(
            modifier = Modifier
                .size(44.dp)
                .clip(RoundedCornerShape(CinelabThemeDefaults.cornerRadiusSm))
                .background(colors.accentSoft),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = CinelabIcons.Download,
                contentDescription = null,
                tint = colors.accent,
                modifier = Modifier.size(22.dp),
            )
        }

        Spacer(Modifier.width(14.dp))

        // Info
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = item.name,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = colors.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(4.dp))
            Row(
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = item.sizeText,
                    fontSize = 10.sp,
                    color = colors.textFaint,
                )
                StatusPill(status = item.status)
            }
            if (item.status == DownloadStatus.ERROR && item.errorMessage != null) {
                Text(item.errorMessage, fontSize = 10.sp, color = colors.textMuted)
            }
            if (item.status == DownloadStatus.DOWNLOADING) {
                Spacer(Modifier.height(6.dp))
                if (item.progress >= 0f) {
                    LinearProgressIndicator(progress = { item.progress }, modifier = Modifier.fillMaxWidth())
                    Text("~${(item.progress * 100).toInt()}%", fontSize = 10.sp, color = colors.textFaint)
                } else {
                    LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                }
            }
        }
        }
        if ((item.isVerifiedComplete && onCancel == null) || onCancel != null || onRetry != null || onRemove != null) {
            Row(Modifier.fillMaxWidth().padding(top = 10.dp).horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                if (item.isVerifiedComplete && onCancel == null) DownloadAction("Play offline", primary = true, onClick = onPlay)
                if (onCancel != null) DownloadAction("Cancel", onClick = onCancel)
                if (onRetry != null) DownloadAction("Retry", primary = true, onClick = onRetry)
                if (onRemove != null) DownloadAction("Remove", onClick = onRemove)
            }
        }
    }
}

@Composable
private fun DownloadAction(text: String, primary: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    val shape = RoundedCornerShape(50)
    val background = if (primary) Color(0xFFE50914) else Color(0xFF29292D)
    Box(Modifier.clip(shape).background(background.copy(alpha = if (enabled) 1f else 0.4f))
        .clickable(enabled = enabled, onClick = onClick).padding(horizontal = 12.dp, vertical = 7.dp)) {
        Text(text, color = Color.White.copy(alpha = if (enabled) 1f else 0.5f), fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun StatusPill(status: DownloadStatus) {
    val (bgColor, textColor) = when (status) {
        DownloadStatus.UNKNOWN -> Color(0xFF3A3A3A) to Color(0xFFB3B3B3)
        DownloadStatus.QUEUED -> Color(0xFF3A3A3A) to Color(0xFFB3B3B3)
        DownloadStatus.DOWNLOADING -> Color(0x29E50914) to Color(0xFFE50914)
        DownloadStatus.DONE -> Color(0x2646C783) to Color(0xFF46C783)
        DownloadStatus.ERROR, DownloadStatus.CANCELLED -> Color(0x26E5484D) to Color(0xFFE5484D)
        DownloadStatus.INTERRUPTED -> Color(0x26F0B34E) to Color(0xFFF0B34E)
    }

    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(99.dp))
            .background(bgColor)
            .padding(horizontal = 8.dp, vertical = 2.dp),
    ) {
        Text(
            text = status.label,
            fontSize = 8.sp,
            fontWeight = FontWeight.ExtraBold,
            color = textColor,
            letterSpacing = 1.sp,
        )
    }
}

internal fun downloadProgressFraction(bytes: Long, total: Long): Float =
    if (bytes < 0 || total <= 0) -1f
    else (bytes.toDouble() / total.toDouble()).toFloat().coerceIn(0f, 1f)

private fun DownloadQueueWrapper.toDisplayItem(): DownloadItem {
    val queued = downloadItem
    val resumed = resumePackage?.item?.ep
    val title = queued?.resultName ?: resumed?.mainName ?: "Download"
    val episode = queued?.episode?.name ?: resumed?.name
    return DownloadItem(
        id = id.toString(),
        name = episode?.takeIf { it.isNotBlank() && it != title }?.let { "$title · $it" } ?: title,
        sizeText = queued?.apiName ?: resumed?.sourceApiName.orEmpty(),
        status = DownloadStatus.UNKNOWN,
    )
}

// ═══════════ Data models ═══════════

data class DownloadItem(
    val id: String,
    val name: String,
    val sizeText: String,
    var status: DownloadStatus,
    val isVerifiedComplete: Boolean = false,
    var progress: Float = -1f,
    val errorMessage: String? = null,
)

enum class DownloadStatus(val label: String) {
    QUEUED("QUEUED"),
    DOWNLOADING("DOWNLOADING"),
    DONE("DONE"),
    ERROR("ERROR"),
    CANCELLED("CANCELLED"),
    INTERRUPTED("INTERRUPTED"),
    UNKNOWN("UNKNOWN"),
}
