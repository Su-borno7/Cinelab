package com.cinelab.ui.player

import android.app.Activity
import android.os.Build
import android.view.WindowManager
import androidx.media3.common.util.UnstableApi

/**
 * Manages window state restoration across navigation.
 * 
 * This provides a fallback mechanism when the player cannot restore window state
 * on exit (e.g., when insetsController is unavailable). The Home screen can check
 * and restore the intended state when it becomes visible.
 * 
 * Usage:
 * - Home screen calls saveHomeWindowState() when it becomes active
 * - Player calls restoreWindowState() on exit
 * - If restoration fails, Home screen calls checkAndRestore() when visible
 */
@UnstableApi
object WindowStateManager {
    
    data class WindowState(
        val cutoutMode: Int?,
        val statusBarVisible: Boolean?,
        val navBarVisible: Boolean?,
        val captionBarVisible: Boolean?,
        val systemBarsBehavior: Int?
    )
    
    // Home's intended window state
    private var homeWindowState: WindowState? = null
    
    // Flag indicating restoration is needed
    var restorationNeeded: Boolean = false
        private set
    
    /**
     * Save Home screen's intended window state.
     * Call this when Home becomes active/visible.
     * 
     * Important: If restoration is pending, this preserves the existing snapshot
     * to avoid overwriting it with potentially altered state.
     */
    fun saveHomeWindowState(activity: Activity) {
        // Don't overwrite existing snapshot while restoration is pending
        // This prevents capturing altered state (e.g., hidden bars) as the baseline
        if (restorationNeeded && homeWindowState != null) {
            return
        }
        
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val cutoutMode = activity.window.attributes.layoutInDisplayCutoutMode
            
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val insets = activity.window.decorView.rootWindowInsets
                val controller = activity.window.insetsController
                
                if (insets != null && controller != null) {
                    homeWindowState = WindowState(
                        cutoutMode = cutoutMode,
                        statusBarVisible = insets.isVisible(android.view.WindowInsets.Type.statusBars()),
                        navBarVisible = insets.isVisible(android.view.WindowInsets.Type.navigationBars()),
                        captionBarVisible = insets.isVisible(android.view.WindowInsets.Type.captionBar()),
                        systemBarsBehavior = controller.systemBarsBehavior
                    )
                }
            } else {
                homeWindowState = WindowState(
                    cutoutMode = cutoutMode,
                    statusBarVisible = null,
                    navBarVisible = null,
                    captionBarVisible = null,
                    systemBarsBehavior = null
                )
            }
        }
    }
    
    /**
     * Attempt to restore Home's window state.
     * Call this when exiting the player.
     * Returns true if restoration succeeded, false if it should be retried later.
     */
    fun restoreWindowState(activity: Activity): Boolean {
        val state = homeWindowState
        
        // If no snapshot exists, we can't restore - mark as needing retry
        // This can happen if initial capture lacked insets or controller
        if (state == null) {
            restorationNeeded = true
            return false
        }
        
        var success = true
        
        // Restore cutout mode
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && state.cutoutMode != null) {
            val attrs = activity.window.attributes
            attrs.layoutInDisplayCutoutMode = state.cutoutMode
            activity.window.attributes = attrs
        }
        
        // Restore system UI state
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val controller = activity.window.insetsController
            
            if (controller != null) {
                // Restore behavior
                state.systemBarsBehavior?.let { behavior ->
                    controller.systemBarsBehavior = behavior
                }
                
                // Restore bar visibility
                state.statusBarVisible?.let { visible ->
                    if (visible) {
                        controller.show(android.view.WindowInsets.Type.statusBars())
                    } else {
                        controller.hide(android.view.WindowInsets.Type.statusBars())
                    }
                }
                
                state.navBarVisible?.let { visible ->
                    if (visible) {
                        controller.show(android.view.WindowInsets.Type.navigationBars())
                    } else {
                        controller.hide(android.view.WindowInsets.Type.navigationBars())
                    }
                }
                
                state.captionBarVisible?.let { visible ->
                    if (visible) {
                        controller.show(android.view.WindowInsets.Type.captionBar())
                    } else {
                        controller.hide(android.view.WindowInsets.Type.captionBar())
                    }
                }
            } else {
                // Controller unavailable, mark for later restoration
                success = false
                restorationNeeded = true
            }
        }
        
        if (success) {
            restorationNeeded = false
        }
        
        return success
    }
    
    /**
     * Check if restoration is needed and perform it.
     * Call this when Home becomes visible.
     */
    fun checkAndRestore(activity: Activity): Boolean {
        if (restorationNeeded) {
            return restoreWindowState(activity)
        }
        return true
    }
}
