package com.cinelab.ui.player

import android.app.Activity
import android.os.Build
import android.view.WindowManager
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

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
    
    // Flag indicating restoration is needed (observable by Compose)
    var restorationNeeded by mutableStateOf(false)
        private set
    
    // Flag indicating player is currently active
    private var playerCount: Int = 0
    private val playerWindows = java.util.WeakHashMap<Activity, PlayerWindowLease<PlayerWindowSnapshot>>()

    internal fun playerWindow(activity: Activity): PlayerWindowLease<PlayerWindowSnapshot> =
        playerWindows.getOrPut(activity) { PlayerWindowLease() }
    
    // Current navigation route (updated by navigation shell)
    private var currentRoute: String? = null
    
    /**
     * Update the current navigation route.
     * Called by navigation shell when destination changes.
     * Used as fallback route guard when callers don't provide route.
     */
    fun updateCurrentRoute(route: String?) {
        currentRoute = route
    }
    
    /**
     * Notify the manager that the player is now active.
     * Call this when the player enters composition.
     */
    fun onPlayerActive() {
        playerCount++
    }
    
    /**
     * Notify the manager that the player is no longer active.
     * Call this when the player exits composition.
     */
    fun onPlayerInactive() {
        playerCount = (playerCount - 1).coerceAtLeast(0)
    }
    
    /**
     * Check if the player is currently active.
     * Used by navigation shell to avoid interfering with player's window management.
     */
    fun isPlayerActive(): Boolean = playerCount > 0
    
    /**
     * App-owned default window state for when no snapshot exists.
     * This is a safe baseline that shows all system bars with default behavior.
     */
    private val defaultWindowState = WindowState(
        cutoutMode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT
        } else null,
        statusBarVisible = true,
        navBarVisible = true,
        captionBarVisible = true,
        systemBarsBehavior = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            android.view.WindowInsetsController.BEHAVIOR_DEFAULT
        } else null
    )

    /**
     * Save Home screen's intended window state.
     * Call this when Home becomes active/visible.
     * 
     * Important: Never capture while restoration is pending, even if no snapshot exists.
     * This prevents capturing altered state (e.g., hidden bars from player) as the baseline.
     */
    fun saveHomeWindowState(activity: Activity) {
        // Never capture while restoration is pending
        // This prevents capturing altered state as the baseline
        if (restorationNeeded) {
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
     * Call this when exiting the player or on navigation changes.
     * Returns true if restoration succeeded, false if it should be retried later.
     * 
     * If no snapshot exists, applies the app-owned default state.
     * 
     * On success, clears the pending restoration flag to prevent later retries
     * from applying stale snapshots.
     */
    fun restoreWindowState(activity: Activity): Boolean {
        // Use captured snapshot or fall back to app-owned default
        val state = homeWindowState ?: defaultWindowState
        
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
            // Clear pending flag to prevent later retries from applying stale snapshots
            restorationNeeded = false
        }
        
        return success
    }
    
    /**
     * Clear pending restoration state.
     * Call this when the player successfully restores on direct exit,
     * to prevent fallback recovery from applying a stale Home snapshot.
     */
    fun clearPendingRestoration() {
        restorationNeeded = false
    }
    
    /**
     * Check if restoration is needed and perform it.
     * Call this when Home becomes visible or on navigation changes.
     * 
     * This method uses two guards to avoid interfering with the player:
     * 1. playerActive flag (set by player lifecycle)
     * 2. currentRoute parameter (destination-based guard)
     * 
     * Both guards are needed because playerActive is only set after the
     * player's DisposableEffect runs, creating a window during navigation
     * where the route guard is necessary.
     * 
     * @param currentRoute The current navigation route (optional).
     *                     Used as a destination-based guard during the
     *                     window before playerActive is set.
     */
    fun checkAndRestore(activity: Activity, route: String? = null): Boolean {
        if (restorationNeeded) {
            // Guard 1: Don't restore if player lifecycle flag is set
            if (isPlayerActive()) {
                return false // Keep pending, don't interfere with player
            }
            
            // Guard 2: Don't restore if navigating to player route
            // Use provided route or fallback to internally tracked currentRoute
            // This covers the window before playerActive is set
            val effectiveRoute = route ?: currentRoute
            if (effectiveRoute?.contains("player", ignoreCase = true) == true) {
                return false // Keep pending, player is about to become active
            }
            
            return restoreWindowState(activity)
        }
        return true
    }
}
