package com.cinelab.ui

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.preference.PreferenceManager
import com.cinelab.ui.navigation.CinelabNavShell
import com.cinelab.ui.theme.CinelabTheme
import com.cinelab.ui.theme.CinelabThemeMode
import com.cinelab.ui.theme.LocalCinelabColors
import com.lagradost.cloudstream3.plugins.PluginManager
import com.lagradost.cloudstream3.utils.Coroutines.ioSafe

/**
 * Cinelab — New Compose-based main activity.
 *
 * This replaces the Fragment-based MainActivity with a fully Compose-driven
 * navigation shell that mirrors the desktop app's UX:
 *
 * - Netflix-style dark theme (#141414 canvas, #E50914 cinema red accent)
 * - Top bar with Cinelab brand + extensions/settings navigation
 * - Bottom navigation bar with Home, Search, Library, Downloads
 * - All screens as Composable functions matching the desktop layout
 *
 * The backend (extensions, playback, downloads, library) is provided by
 * the existing CloudStream3 infrastructure — this activity only replaces
 * the UI layer.
 */
class CinelabActivity : ComponentActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        // Initialize plugins — same logic as MainActivity
        initializePlugins()

        setContent {
            CinelabTheme(
                mode = CinelabThemeMode.Netflix,
            ) {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = LocalCinelabColors.current.background,
                ) {
                    CinelabNavShell()
                }
            }
        }
    }

    private fun initializePlugins() {
        if (!PluginManager.checkSafeModeFile()) {
            ioSafe {
                val settingsManager = PreferenceManager.getDefaultSharedPreferences(this@CinelabActivity)
                val autoUpdate = settingsManager.getBoolean(
                    getString(com.lagradost.cloudstream3.R.string.auto_update_plugins_key),
                    true
                )
                val now = System.currentTimeMillis()
                val lastPluginUpdateCheck = settingsManager.getLong("plugin_update_check_last_key", 0L)
                val isPluginUpdateCheckDue = now - lastPluginUpdateCheck > 3600000L // 1 hour

                if (autoUpdate && isPluginUpdateCheckDue) {
                    settingsManager.edit().putLong("plugin_update_check_last_key", now).apply()
                    PluginManager.___DO_NOT_CALL_FROM_A_PLUGIN_updateAllOnlinePluginsAndLoadThem(this@CinelabActivity)
                } else {
                    PluginManager.___DO_NOT_CALL_FROM_A_PLUGIN_loadAllOnlinePlugins(this@CinelabActivity)
                }

                PluginManager.___DO_NOT_CALL_FROM_A_PLUGIN_loadAllLocalPlugins(this@CinelabActivity, false)
            }
        }
    }
}
