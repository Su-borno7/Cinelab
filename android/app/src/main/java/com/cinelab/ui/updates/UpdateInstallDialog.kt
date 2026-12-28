package com.cinelab.ui.updates

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.cinelab.ui.bridge.CinelabBridge
import com.cinelab.ui.components.GhostButton
import com.cinelab.ui.components.liquidGlass
import java.io.File
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

private sealed interface InstallState {
    data object Available : InstallState
    data object Downloading : InstallState
    data class Ready(val file: File) : InstallState
    data class PermissionNeeded(val file: File) : InstallState
    data class Error(val message: String) : InstallState
}

private fun canInstall(context: android.content.Context): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.packageManager.canRequestPackageInstalls()

private fun progressText(progress: UpdateProgress): String {
    fun mb(bytes: Long): String = String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
    return if (progress.total != null && progress.total > 0) {
        "${mb(progress.bytes)} / ${mb(progress.total)} · ${progress.percent ?: 0}%"
    } else "${mb(progress.bytes)} downloaded"
}

@Composable
internal fun UpdateInstallDialog(release: UpdateRelease, onDismiss: () -> Unit, onSkip: () -> Unit) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()
    val downloader = remember(context) { UpdateApkDownloader(context.applicationContext) }
    var state by remember(release.version) { mutableStateOf<InstallState>(InstallState.Available) }
    val progressFlow = remember(release.version) { MutableStateFlow(UpdateProgress(0, null)) }
    val progress by progressFlow.collectAsState()
    var downloadJob by remember { mutableStateOf<Job?>(null) }

    fun startDownload() {
        if (state == InstallState.Downloading) return
        state = InstallState.Downloading
        progressFlow.value = UpdateProgress(0, null)
        downloadJob = scope.launch {
            try {
                val file = downloader.download(release) { progressFlow.value = it }
                state = if (canInstall(context)) InstallState.Ready(file) else InstallState.PermissionNeeded(file)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                state = InstallState.Error("Couldn't download or verify this update. Try again or open Releases in your browser.")
            }
        }
    }

    fun openBrowser() {
        try {
            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(RELEASES_PAGE))
                .addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: ActivityNotFoundException) {
            state = InstallState.Error("No app can open the Releases page.")
        } catch (_: SecurityException) {
            state = InstallState.Error("Unable to open the Releases page.")
        }
    }

    fun install(file: File) {
        if (!file.isFile || file.length() <= 0) {
            state = InstallState.Error("The update file is no longer available. Download it again.")
            return
        }
        if (!canInstall(context)) {
            state = InstallState.PermissionNeeded(file)
            return
        }
        try {
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.provider", file)
            val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
        } catch (_: Exception) {
            state = InstallState.Error("Couldn't open the Android installer. Try again or open Releases in your browser.")
        }
    }

    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                val current = state
                if (current is InstallState.PermissionNeeded && canInstall(context)) state = InstallState.Ready(current.file)
            }
        }
        lifecycle.lifecycle.addObserver(observer)
        onDispose { lifecycle.lifecycle.removeObserver(observer) }
    }

    fun dismiss() {
        downloadJob?.cancel()
        onDismiss()
    }

    AlertDialog(
        onDismissRequest = { dismiss() },
        modifier = Modifier.liquidGlass(RoundedCornerShape(24.dp), panel = true).testTag("update-install-dialog"),
        containerColor = Color.Transparent, titleContentColor = Color.White, textContentColor = Color.White,
        title = { Text("Update available: v${release.version}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Current: v${CinelabBridge.getAppVersion(context)}  →  New: v${release.version}")
                when (val current = state) {
                    InstallState.Available -> if (release.notes.isNotBlank()) {
                        Text(release.notes, modifier = Modifier.heightIn(max = 120.dp).verticalScroll(rememberScrollState()))
                    }
                    InstallState.Downloading -> {
                        Text(progressText(progress), modifier = Modifier.testTag("update-progress"))
                        val percent = progress.percent
                        if (percent == null) LinearProgressIndicator(Modifier.fillMaxWidth().height(4.dp), color = Color(0xFFE50914))
                        else LinearProgressIndicator(progress = { percent / 100f }, modifier = Modifier.fillMaxWidth().height(4.dp), color = Color(0xFFE50914))
                    }
                    is InstallState.Ready -> Text("Ready to install.")
                    is InstallState.PermissionNeeded -> Text("Android needs permission to install updates from Cinelab. Allow installs, then return here and tap Install now.")
                    is InstallState.Error -> Text(current.message)
                }
                Text(UPDATE_CREDIT, color = Color(0xFFFF6B73), fontWeight = FontWeight.Bold)
            }
        },
        confirmButton = {
            val current = state
            val label = when (current) {
                InstallState.Available -> "Download"
                InstallState.Downloading -> null
                is InstallState.Ready -> "Install now"
                is InstallState.PermissionNeeded -> "Allow installs"
                is InstallState.Error -> "Retry"
            }
            if (label != null) Button(
                onClick = {
                    when (current) {
                        InstallState.Available, is InstallState.Error -> startDownload()
                        is InstallState.Ready -> install(current.file)
                        is InstallState.PermissionNeeded -> try {
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                                context.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                    Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                            } else install(current.file)
                        } catch (_: Exception) {
                            state = InstallState.Error("Couldn't open install permissions. Open Releases in your browser instead.")
                        }
                        InstallState.Downloading -> Unit
                    }
                }, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFE50914), contentColor = Color.White)
            ) { Text(label) }
        },
        dismissButton = {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                when (state) {
                    InstallState.Downloading -> GhostButton("Cancel", onDark = true, small = true, onClick = {
                        downloadJob?.cancel(); state = InstallState.Available
                    })
                    is InstallState.Error -> {
                        GhostButton("Close", onDark = true, small = true, onClick = { dismiss() })
                        GhostButton("Open in browser", onDark = true, small = true, onClick = { openBrowser() })
                    }
                    InstallState.Available -> {
                        GhostButton("Later", onDark = true, small = true, onClick = { dismiss() })
                        GhostButton("Skip version", onDark = true, small = true, onClick = { onSkip() })
                    }
                    else -> GhostButton("Later", onDark = true, small = true, onClick = { dismiss() })
                }
            }
        },
    )
}
