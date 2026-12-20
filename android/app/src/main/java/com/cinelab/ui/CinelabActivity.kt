package com.cinelab.ui

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import com.cinelab.ui.navigation.CinelabNavShell
import com.cinelab.ui.theme.CinelabTheme
import com.cinelab.ui.theme.CinelabThemeMode
import com.cinelab.ui.theme.LocalCinelabColors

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
}
