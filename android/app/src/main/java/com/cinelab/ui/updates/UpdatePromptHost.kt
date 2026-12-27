package com.cinelab.ui.updates

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.preference.PreferenceManager
import com.cinelab.ui.bridge.CinelabBridge
import com.cinelab.ui.components.AccentButton
import com.cinelab.ui.components.GhostButton
import com.cinelab.ui.player.WindowStateManager
import com.cinelab.ui.theme.LocalCinelabColors
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val SKIPPED_VERSION_KEY = "cinelab_skipped_update_version"

/** An activity recreation must not cause a second automatic check in the same process. */
internal object UpdateSession {
    private var checked = false
    @Synchronized fun beginAutomaticCheck(): Boolean {
        if (checked) return false
        checked = true
        return true
    }
}

@Composable
internal fun UpdatePromptHost(
    isPlayer: Boolean,
    snackbar: SnackbarHostState,
    checkerOverride: AppUpdateChecker? = null,
    content: @Composable (onManualCheck: () -> Unit) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val prefs = remember(context) { PreferenceManager.getDefaultSharedPreferences(context.applicationContext) }
    val checker = remember(checkerOverride) { checkerOverride ?: AppUpdateChecker() }
    var inFlight by remember { mutableStateOf(false) }
    var manualRequested by remember { mutableStateOf(false) }
    var pendingRelease by remember { mutableStateOf<UpdateRelease?>(null) }
    var pendingMessage by remember { mutableStateOf<String?>(null) }
    var safeToShow by remember { mutableStateOf(false) }

    fun startCheck(manual: Boolean) {
        if (manual) manualRequested = true
        if (inFlight) return
        inFlight = true
        scope.launch {
            try {
                val result = checker.check(CinelabBridge.getAppVersion(context))
                val isManual = manualRequested
                manualRequested = false
                when (result) {
                    is UpdateCheckResult.Available -> {
                        if (shouldPromptForUpdate(result.release.version, prefs.getString(SKIPPED_VERSION_KEY, null), isManual)) {
                            pendingRelease = result.release
                        }
                    }
                    UpdateCheckResult.UpToDate -> if (isManual) pendingMessage = "Cinelab is up to date."
                    UpdateCheckResult.Failed -> if (isManual) pendingMessage = "Couldn't check for updates. Check your connection and try again."
                }
            } finally {
                inFlight = false
            }
        }
    }

    // Wait for the first frame so startup and playback are never blocked by I/O.
    LaunchedEffect(Unit) {
        withFrameNanos { }
        if (UpdateSession.beginAutomaticCheck()) startCheck(false)
    }
    // Navigation transitions can leave an outgoing player composed briefly after its route changes.
    LaunchedEffect(isPlayer) {
        safeToShow = false
        if (!isPlayer) {
            while (WindowStateManager.isPlayerActive()) delay(100)
            safeToShow = true
        }
    }
    LaunchedEffect(pendingMessage, safeToShow, isPlayer) {
        val message = pendingMessage
        if (message != null && safeToShow && !isPlayer) {
            pendingMessage = null
            snackbar.showSnackbar(message)
        }
    }

    content { startCheck(true) }
    val release = pendingRelease
    if (release != null && safeToShow && !isPlayer) {
        val colors = LocalCinelabColors.current
        AlertDialog(
            onDismissRequest = { pendingRelease = null },
            title = { Text("Update available: v${release.version}") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Current: v${CinelabBridge.getAppVersion(context)}  →  New: v${release.version}")
                    if (release.notes.isNotBlank()) {
                        Text(release.notes, modifier = Modifier.heightIn(max = 160.dp).verticalScroll(rememberScrollState()))
                    }
                    Text(UPDATE_CREDIT, color = colors.accent, fontWeight = FontWeight.Bold)
                }
            },
            confirmButton = {
                AccentButton("Download", onClick = {
                    val url = safeGithubUrl(release.url) ?: RELEASES_PAGE
                    try {
                        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE))
                        pendingRelease = null
                    } catch (_: ActivityNotFoundException) {
                        Toast.makeText(context, "No app can open the download link.", Toast.LENGTH_LONG).show()
                    } catch (_: SecurityException) {
                        Toast.makeText(context, "Unable to open the download link.", Toast.LENGTH_LONG).show()
                    }
                })
            },
            dismissButton = {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    GhostButton("Later", small = true, onClick = { pendingRelease = null })
                    GhostButton("Skip version", small = true, onClick = {
                        prefs.edit().putString(SKIPPED_VERSION_KEY, release.version.toString()).apply()
                        pendingRelease = null
                    })
                }
            },
        )
    }
}
