package com.cinelab.ui.updates

import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.preference.PreferenceManager
import com.cinelab.ui.bridge.CinelabBridge
import com.cinelab.ui.player.WindowStateManager
import kotlinx.coroutines.delay
import kotlinx.coroutines.Job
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
    var deferredCheck by remember { mutableStateOf(false) }
    var checkJob by remember { mutableStateOf<Job?>(null) }

    fun startCheck(manual: Boolean) {
        if (manual) manualRequested = true
        if (isPlayer || !safeToShow) {
            deferredCheck = true
            return
        }
        if (inFlight) return
        inFlight = true
        checkJob = scope.launch {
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
        if (UpdateSession.beginAutomaticCheck()) deferredCheck = true
    }
    // Cancel a running HTTP call on player entry; retry only after player disposal.
    LaunchedEffect(isPlayer) {
        safeToShow = false
        if (isPlayer) {
            if (inFlight) {
                deferredCheck = true
                checkJob?.cancel()
            }
        } else {
            while (WindowStateManager.isPlayerActive()) delay(100)
            safeToShow = true
        }
    }
    LaunchedEffect(safeToShow, isPlayer, inFlight, deferredCheck) {
        if (safeToShow && !isPlayer && !inFlight && deferredCheck) {
            deferredCheck = false
            startCheck(false)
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
        UpdateInstallDialog(release, onDismiss = { pendingRelease = null }, onSkip = {
            prefs.edit().putString(SKIPPED_VERSION_KEY, release.version.toString()).apply()
            pendingRelease = null
        })
    }
}
