package com.cinelab.ui

import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity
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

class CinelabActivity : AppCompatActivity() {

    companion object {
        // StateFlow to track when plugins are initialized
        private val _pluginsInitialized = MutableStateFlow(false)
        val pluginsInitialized: StateFlow<Boolean> = _pluginsInitialized.asStateFlow()
    }

    internal var subtitlePickerOpen: Boolean = false

    var playerInPictureInPicture by mutableStateOf(false)
        private set

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: android.content.res.Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        playerInPictureInPicture = isInPictureInPictureMode
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        // API 31+ uses auto-enter for the gesture transition. Older versions need
        // an explicit request while the player owns the activity.
        if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.S && !subtitlePickerOpen) {
            com.cinelab.ui.player.enterPlayerPip(this)
        }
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
        // The legacy activity previously owned queue recovery; Compose must also
        // initialize it so persisted downloads can resume after process restart.
        com.lagradost.cloudstream3.utils.downloader.DownloadQueueManager.init(applicationContext)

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
        
        // Check and restore window state if needed (fallback for player exit)
        // This handles cases where the player couldn't restore on exit
        com.cinelab.ui.player.WindowStateManager.checkAndRestore(this)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        // Also check on window focus change for better coverage
        // This handles cases where onResume isn't called during in-activity navigation
        if (hasFocus) {
            com.cinelab.ui.player.WindowStateManager.checkAndRestore(this)
        }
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
            
            // Check how many plugins are registered
            val pluginsOnline = PluginManager.getPluginsOnline()
            val pluginsLocal = PluginManager.getPluginsLocal()
            android.util.Log.d("CinelabActivity", "Plugins online: ${pluginsOnline.size}, local: ${pluginsLocal.size}")
            
            pluginsOnline.forEach { plugin ->
                android.util.Log.d("CinelabActivity", "  Online plugin: ${plugin.internalName} v${plugin.version}")
            }

            if (!PluginManager.checkSafeModeFile()) {
                // Load installed code first, without waiting for remote repositories.
                PluginManager.___DO_NOT_CALL_FROM_A_PLUGIN_loadAllOnlinePlugins(this@CinelabActivity)
                PluginManager.loadedOnlinePlugins = true

                android.util.Log.d("CinelabActivity", "After online plugins - allProviders: ${APIHolder.allProviders.size}")

                android.util.Log.d("CinelabActivity", "Loading all local plugins...")
                PluginManager.___DO_NOT_CALL_FROM_A_PLUGIN_loadAllLocalPlugins(this@CinelabActivity, false)
                
                android.util.Log.d("CinelabActivity", "After local plugins - allProviders: ${APIHolder.allProviders.size}")
            } else {
                android.util.Log.w("CinelabActivity", "Safe mode enabled, skipping plugin loading")
            }

            // Now that plugins are loaded, call initAll() to initialize all providers
            android.util.Log.d("CinelabActivity", "Calling APIHolder.initAll()...")
            APIHolder.allProviders.withLock {
                APIHolder.allProviders.forEach { provider ->
                    try { provider.init() }
                    catch (e: Exception) { android.util.Log.w("CinelabActivity", "Provider initialization failed: ${provider.name}", e) }
                }
            }
            APIHolder.apiMap = null
            
            android.util.Log.d("CinelabActivity", "After initAll - allProviders: ${APIHolder.allProviders.size}")

            // Rebuild apis list with proper deduplication (matching MainActivity logic)
            android.util.Log.d("CinelabActivity", "Rebuilding apis list...")
            APIHolder.apis = APIHolder.allProviders.distinctBy {
                it.lang + it.name + it.mainUrl + it::class.qualifiedName
            }
            APIHolder.apiMap = null

            android.util.Log.d("CinelabActivity", "Final counts - allProviders: ${APIHolder.allProviders.size}, apis: ${APIHolder.apis.size}")
            
            // Log each provider
            APIHolder.apis.withLock {
                APIHolder.apis.forEach { api ->
                    android.util.Log.d("CinelabActivity", "  Provider: ${api.name} (hasMainPage=${api.hasMainPage}, lang=${api.lang})")
                }
            }
            
            val providersWithMainPage = APIHolder.apis.count { it.hasMainPage }
            android.util.Log.d("CinelabActivity", "Providers with hasMainPage: $providersWithMainPage")
            android.util.Log.d("CinelabActivity", "=== Plugin initialization complete ===")

            // Notify that plugins are initialized
            _pluginsInitialized.value = true

            // Stage updates only after Home/Search can use the installed plugins.
            // Do not unload active providers or record a failed/partial attempt as success.
            val appContext = applicationContext
            if (!PluginManager.isSafeMode() &&
                com.lagradost.cloudstream3.plugins.PluginUpdatePreferences.isEnabled(appContext) &&
                com.lagradost.cloudstream3.plugins.PluginUpdatePreferences.isDue(appContext, System.currentTimeMillis())) {
                val clean = com.lagradost.cloudstream3.plugins.updateAttempt({
                    PluginManager.stageOnlinePluginUpdates(this@CinelabActivity)
                }) { android.util.Log.w("CinelabActivity", "Plugin update check failed", it) }
                if (clean == true) com.lagradost.cloudstream3.plugins.PluginUpdatePreferences.markSuccessful(appContext, System.currentTimeMillis())
            }
        }
    }
}
