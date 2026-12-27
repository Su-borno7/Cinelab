package com.cinelab.ui.player

import android.app.Activity
import android.app.PictureInPictureParams
import android.content.pm.PackageManager
import android.os.Build

/** PiP is available only while the player owns the activity. */
internal fun canEnterPlayerPip(api: Int, supported: Boolean, playerActive: Boolean): Boolean =
    api >= Build.VERSION_CODES.O && supported && playerActive

internal fun supportsPlayerPip(activity: Activity): Boolean =
    activity.packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)

internal fun setPlayerAutoPip(activity: Activity, enabled: Boolean) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && supportsPlayerPip(activity)) {
        runCatching {
            activity.setPictureInPictureParams(PictureInPictureParams.Builder().setAutoEnterEnabled(enabled).build())
        }
    }
}

internal fun enterPlayerPip(activity: Activity): Boolean {
    if (!canEnterPlayerPip(Build.VERSION.SDK_INT, supportsPlayerPip(activity), WindowStateManager.isPlayerActive())) return false
    return try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val params = PictureInPictureParams.Builder()
            // Keep gesture auto-entry armed after returning from manual PiP.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) params.setAutoEnterEnabled(true)
            activity.enterPictureInPictureMode(params.build())
        } else false
    } catch (_: IllegalStateException) { false }
      catch (_: IllegalArgumentException) { false }
      catch (_: SecurityException) { false }
}
