package com.cinelab.ui

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.preference.PreferenceManager
import com.cinelab.ui.navigation.CinelabNavShell
import com.cinelab.ui.theme.AccentSwatches
import com.cinelab.ui.theme.CinemaRed
import com.cinelab.ui.theme.CinelabTheme
import com.cinelab.ui.theme.CinelabThemeMode
import com.cinelab.ui.theme.LocalCinelabColors
import com.lagradost.cloudstream3.APIHolder
import com.lagradost.cloudstream3.MainAPI
import com.lagradost.cloudstream3.app
import com.lagradost.cloudstream3.insecureApp
import com.lagradost.cloudstream3.network.initClient
import com.lagradost.cloudstream3.SettingsJson
import com.lagradost.cloudstream3.plugins.PluginManager
import com.lagradost.cloudstream3.utils.Coroutines.ioSafe
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

class CinelabActivity : ComponentActivity() {

    companion object {
        // StateFlow to track when plugins are initialized
        private val _pluginsInitialized = MutableStateFlow(false)
        val pluginsInitialized: StateFlow<Boolean> = _pluginsInitialized.asStateFlow()
    }

    // Theme state — read from SharedPreferences, updated when settings change
    private var themeMode by mutableStateOf(CinelabThemeMode.Netflix)
    private var accentIndex by mutableIntStateOf(0)

    override fun onCreate(savedInstanceState: Bundle?) {
        // CRITICAL: Initialize HTTP clients BEFORE anything else.
        // Without this, NO network requests work and plugins can't load content!
        app.initClient(this, ignoreSSL = false)
        insecureApp.initClient(this, ignoreSSL = true)

        // Initialize provider settings (needed for NSFW toggle and provider config)
        val settingsManager = PreferenceManager.getDefaultSharedPreferences(this)
        val settingsForProvider = SettingsJson()
        settingsForProvider.enableAdult = settingsManager.getBoolean(
            getString(com.lagradost.cloudstream3.R.string.enable_nsfw_on_providers_key),
            false
        )
        MainAPI.settingsForProvider = settingsForProvider

        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        // Read saved theme preferences
        loadThemePrefs()

        // Initialize common activity components (required for plugin system)
        com.lagradost.cloudstream3.CommonActivity.init(this)

        initializePlugins()

        setContent {
            val accent = AccentSwatches.getOrNull(accentIndex) ?: CinemaRed

            CinelabTheme(
                mode = themeMode,
                accent = accent,
            ) {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = LocalCinelabColors.current.background,
                ) {
                    CinelabNavShell(
                        onThemeChanged = { mode, accent ->
                            themeMode = mode
                            accentIndex = accent
                        },
                    )
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        // Re-read theme prefs in case settings changed
        loadThemePrefs()
    }

    private fun loadThemePrefs() {
        val prefs = PreferenceManager.getDefaultSharedPreferences(this)
        themeMode = when (prefs.getString("theme_mode", "0")?.toIntOrNull() ?: 0) {
            0 -> CinelabThemeMode.Netflix
            1 -> CinelabThemeMode.AmoledBlack
            2 -> CinelabThemeMode.LinenLight
            else -> CinelabThemeMode.Netflix
        }
        accentIndex = prefs.getString("accent_index", "0")?.toIntOrNull()?.coerceIn(0, AccentSwatches.size - 1) ?: 0
    }

    private fun initializePlugins() {
        ioSafe {
            android.util.Log.d("CinelabActivity", "=== Starting plugin initialization ===")

            if (!PluginManager.checkSafeModeFile()) {
                val prefs = PreferenceManager.getDefaultSharedPreferences(this@CinelabActivity)
                val autoUpdate = prefs.getBoolean(
                    getString(com.lagradost.cloudstream3.R.string.auto_update_plugins_key),
                    true
                )
                val now = System.currentTimeMillis()
                val lastPluginUpdateCheck = prefs.getLong("plugin_update_check_last_key", 0L)
                val isPluginUpdateCheckDue = now - lastPluginUpdateCheck > 3600000L

                if (autoUpdate && isPluginUpdateCheckDue) {
                    prefs.edit().putLong("plugin_update_check_last_key", now).apply()
                    android.util.Log.d("CinelabActivity", "Updating all online plugins...")
                    PluginManager.___DO_NOT_CALL_FROM_A_PLUGIN_updateAllOnlinePluginsAndLoadThem(this@CinelabActivity)
                } else {
                    android.util.Log.d("CinelabActivity", "Loading all online plugins...")
                    PluginManager.___DO_NOT_CALL_FROM_A_PLUGIN_loadAllOnlinePlugins(this@CinelabActivity)
                }

                android.util.Log.d("CinelabActivity", "Loading all local plugins...")
                PluginManager.___DO_NOT_CALL_FROM_A_PLUGIN_loadAllLocalPlugins(this@CinelabActivity, false)
            }

            // Now that plugins are loaded, call initAll() to initialize all providers
            APIHolder.initAll()

            // Rebuild apis list with proper deduplication (matching MainActivity logic)
            APIHolder.apis = APIHolder.allProviders.distinctBy {
                it.lang + it.name + it.mainUrl + it::class.qualifiedName
            }
            APIHolder.apiMap = null

            android.util.Log.d("CinelabActivity", "After loading - allProviders: ${APIHolder.allProviders.size}, apis: ${APIHolder.apis.size}")
            android.util.Log.d("CinelabActivity", "Providers with hasMainPage: ${APIHolder.apis.count { it.hasMainPage }}")
            android.util.Log.d("CinelabActivity", "=== Plugin initialization complete ===")

            // Notify that plugins are initialized
            _pluginsInitialized.value = true
        }
    }
}
