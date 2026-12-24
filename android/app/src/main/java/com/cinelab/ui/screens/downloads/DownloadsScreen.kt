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
import com.cinelab.ui.components.*
import com.cinelab.ui.theme.CinelabThemeDefaults
import com.cinelab.ui.theme.LocalCinelabColors
import androidx.compose.ui.platform.LocalContext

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
    val downloads = remember { mutableStateListOf<DownloadItem>() }

    // Load downloads from the download store
    LaunchedEffect(Unit) {
        try {
            val stored = CinelabBridge.loadDownloads(context)
            downloads.clear()
            downloads.addAll(stored.map { info ->
                DownloadItem(
                    id = info.id,
                    name = info.name,
                    sizeText = info.apiName,
                    status = when (info.statusText.lowercase()) {
                        "done", "downloaded" -> DownloadStatus.DONE
                        "downloading" -> DownloadStatus.DOWNLOADING
                        "paused" -> DownloadStatus.INTERRUPTED
                        "failed" -> DownloadStatus.ERROR
                        "stopped" -> DownloadStatus.CANCELLED
                        else -> DownloadStatus.DONE
                    },
                )
            })
        } catch (e: Exception) {
            android.util.Log.w("DownloadsScreen", "Load failed: ${e.message}")
        }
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
                        text = "Direct files as-is · HLS/DASH remuxed to MP4",
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.textFaint,
                        letterSpacing = 1.6.sp,
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (downloads.any { it.status == DownloadStatus.DONE }) {
                        GhostButton(
                            text = "Clear finished",
                            onClick = {
                                downloads.removeAll { it.status == DownloadStatus.DONE }
                            },
                            small = true,
                        )
                    }
                }
            }
        }

        // Download items
        if (downloads.isNotEmpty()) {
            items(downloads, key = { it.id }) { item ->
                DownloadRow(
                    item = item,
                    onCancel = { item.status = DownloadStatus.CANCELLED },
                    onRemove = { downloads.remove(item) },
                    onRetry = { item.status = DownloadStatus.QUEUED },
                )
            }
        }

        // Empty state
        if (downloads.isEmpty()) {
            item(key = "empty") {
                EmptyState(
                    title = "No downloads yet",
                    description = "Pick a stream on any title page and press the download button.",
                )
            }
        }
    }
}

@Composable
private fun DownloadRow(
    item: DownloadItem,
    onCancel: () -> Unit,
    onRemove: () -> Unit,
    onRetry: () -> Unit,
) {
    val colors = LocalCinelabColors.current
    val shape = RoundedCornerShape(CinelabThemeDefaults.cornerRadius)

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.surface)
            .border(1.dp, colors.borderSoft, shape)
            .padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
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
            if (item.status == DownloadStatus.DOWNLOADING && item.progress > 0f) {
                Spacer(Modifier.height(6.dp))
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(3.dp)
                        .clip(RoundedCornerShape(4.dp))
                        .background(colors.surface3),
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxHeight()
                            .fillMaxWidth(item.progress)
                            .background(colors.accent),
                    )
                }
            }
        }

        Spacer(Modifier.width(8.dp))

        // Actions
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            when (item.status) {
                DownloadStatus.DOWNLOADING -> IconButton(onClick = onCancel, modifier = Modifier.size(32.dp)) {
                    Icon(CinelabIcons.Close, contentDescription = "Cancel", tint = colors.textMuted, modifier = Modifier.size(16.dp))
                }
                DownloadStatus.ERROR, DownloadStatus.CANCELLED, DownloadStatus.INTERRUPTED -> IconButton(onClick = onRetry, modifier = Modifier.size(32.dp)) {
                    Icon(CinelabIcons.Refresh, contentDescription = "Retry", tint = colors.accent, modifier = Modifier.size(16.dp))
                }
                DownloadStatus.DONE -> IconButton(onClick = onRemove, modifier = Modifier.size(32.dp)) {
                    Icon(CinelabIcons.Delete, contentDescription = "Remove", tint = colors.textMuted, modifier = Modifier.size(16.dp))
                }
                else -> {}
            }
        }
    }
}

@Composable
private fun StatusPill(status: DownloadStatus) {
    val (bgColor, textColor) = when (status) {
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

// ═══════════ Data models ═══════════

data class DownloadItem(
    val id: String,
    val name: String,
    val sizeText: String,
    var status: DownloadStatus,
    var progress: Float = 0f,
)

enum class DownloadStatus(val label: String) {
    QUEUED("QUEUED"),
    DOWNLOADING("DOWNLOADING"),
    DONE("DONE"),
    ERROR("ERROR"),
    CANCELLED("CANCELLED"),
    INTERRUPTED("INTERRUPTED"),
}
