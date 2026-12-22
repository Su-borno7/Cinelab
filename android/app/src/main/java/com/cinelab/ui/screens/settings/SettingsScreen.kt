package com.cinelab.ui.screens.settings

import com.cinelab.ui.theme.CinelabIcons

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavHostController
import com.cinelab.ui.bridge.CinelabBridge
import com.cinelab.ui.components.*
import com.cinelab.ui.theme.AccentSwatches
import com.cinelab.ui.theme.CinelabThemeDefaults
import com.cinelab.ui.theme.LocalCinelabColors

@Composable
fun SettingsScreen(
    navController: NavHostController,
    onThemeChanged: (com.cinelab.ui.theme.CinelabThemeMode, Int) -> Unit = { _, _ -> },
) {
    val colors = LocalCinelabColors.current
    val context = LocalContext.current

    // All settings backed by real storage
    var autoplayEnabled by remember { mutableStateOf(CinelabBridge.getPref(context, "autoplay_next_key", true)) }
    var rememberPos by remember { mutableStateOf(CinelabBridge.getPref(context, "remember_pos", true)) }
    var autoUpdateExt by remember { mutableStateOf(CinelabBridge.getPref(context, "auto_update_plugins", true)) }
    var jsDelivrProxy by remember { mutableStateOf(CinelabBridge.getKeyBool(context, "jsdelivr_proxy_key", false)) }
    var nsfwEnabled by remember { mutableStateOf(CinelabBridge.getPref(context, "enable_nsfw_on_providers_key", false)) }
    var tmdbKey by remember { mutableStateOf(CinelabBridge.getPrefString(context, "tmdb_key", "")) }
    var reduceMotion by remember { mutableStateOf(CinelabBridge.getPref(context, "reduce_motion", false)) }
    var skipIntro by remember { mutableStateOf(CinelabBridge.getPrefString(context, "skip_intro_seconds", "85")) }

    // Appearance settings
    var themeIndex by remember { mutableIntStateOf(CinelabBridge.getPrefString(context, "theme_mode", "0").toIntOrNull() ?: 0) }
    var accentIndex by remember { mutableIntStateOf(CinelabBridge.getPrefString(context, "accent_index", "0").toIntOrNull() ?: 0) }

    // Playback settings
    var qualityIndex by remember { mutableIntStateOf(CinelabBridge.getPrefString(context, "default_quality", "0").toIntOrNull() ?: 0) }

    // Subtitle settings
    var subtitleSizeIndex by remember { mutableIntStateOf(CinelabBridge.getPrefString(context, "subtitle_size", "1").toIntOrNull() ?: 1) }
    var subtitleColorIndex by remember { mutableIntStateOf(CinelabBridge.getPrefString(context, "subtitle_color", "0").toIntOrNull() ?: 0) }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.background),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        // Header
        item(key = "header") {
            Column {
                Text(
                    text = "Settings",
                    fontSize = 26.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = colors.text,
                    letterSpacing = (-0.3).sp,
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    text = "Made to be tweaked",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.textFaint,
                    letterSpacing = 1.6.sp,
                )
            }
        }

        // ── Appearance ──
        item(key = "appearance") {
            SettingsCard(title = "APPEARANCE", subtitle = "Look & feel") {

                SettingsRow(label = "Theme", hint = "Choose the overall look") {
                    SegmentedControl(
                        options = listOf("Netflix", "AMOLED", "Light"),
                        selectedIndex = themeIndex,
                        onSelected = {
                            themeIndex = it
                            CinelabBridge.setPrefString(context, "theme_mode", it.toString())
                            val mode = when (it) {
                                0 -> com.cinelab.ui.theme.CinelabThemeMode.Netflix
                                1 -> com.cinelab.ui.theme.CinelabThemeMode.AmoledBlack
                                2 -> com.cinelab.ui.theme.CinelabThemeMode.LinenLight
                                else -> com.cinelab.ui.theme.CinelabThemeMode.Netflix
                            }
                            onThemeChanged(mode, accentIndex)
                        },
                    )
                }

                SettingsRow(label = "Accent colour", hint = "Brand highlight") {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        AccentSwatches.take(6).forEachIndexed { index, color ->
                            val isSelected = index == accentIndex
                            Box(
                                modifier = Modifier
                                    .size(28.dp)
                                    .clip(CircleShape)
                                    .background(color)
                                    .then(
                                        if (isSelected) Modifier.border(3.dp, colors.background, CircleShape)
                                        else Modifier
                                    )
                                    .then(
                                        if (isSelected) Modifier.border(2.dp, Color.White, CircleShape)
                                        else Modifier.border(1.dp, colors.borderSoft, CircleShape)
                                    )
                                    .clickable {
                                        accentIndex = index
                                        CinelabBridge.setPrefString(context, "accent_index", index.toString())
                                        val mode = when (themeIndex) {
                                            0 -> com.cinelab.ui.theme.CinelabThemeMode.Netflix
                                            1 -> com.cinelab.ui.theme.CinelabThemeMode.AmoledBlack
                                            2 -> com.cinelab.ui.theme.CinelabThemeMode.LinenLight
                                            else -> com.cinelab.ui.theme.CinelabThemeMode.Netflix
                                        }
                                        onThemeChanged(mode, index)
                                    },
                            )
                        }
                    }
                }

                SettingsRow(label = "Reduce motion", hint = "Minimise animations") {
                    Switch(
                        checked = reduceMotion,
                        onCheckedChange = { reduceMotion = it; CinelabBridge.setPref(context, "reduce_motion", it) },
                        colors = switchColors(),
                    )
                }
            }
        }

        // ── Playback ──
        item(key = "playback") {
            SettingsCard(title = "PLAYBACK", subtitle = "Player behaviour") {

                SettingsRow(label = "Default quality", hint = "Preferred stream quality") {
                    SegmentedControl(
                        options = listOf("Auto", "High", "Low"),
                        selectedIndex = qualityIndex,
                        onSelected = {
                            qualityIndex = it
                            CinelabBridge.setPrefString(context, "default_quality", it.toString())
                        },
                    )
                }

                SettingsRow(label = "Skip intro (seconds)", hint = "Auto-seek at episode start") {
                    OutlinedTextField(
                        value = skipIntro,
                        onValueChange = {
                            // Only allow numeric input
                            val filtered = it.filter { c -> c.isDigit() }.take(3)
                            skipIntro = filtered
                            CinelabBridge.setPrefString(context, "skip_intro_seconds", filtered)
                        },
                        singleLine = true,
                        modifier = Modifier.width(84.dp),
                        colors = textFieldColors(),
                    )
                }

                SettingsRow(label = "Autoplay next episode", hint = "Start next on ended") {
                    Switch(
                        checked = autoplayEnabled,
                        onCheckedChange = { autoplayEnabled = it; CinelabBridge.setPref(context, "autoplay_next_key", it) },
                        colors = switchColors(),
                    )
                }

                SettingsRow(label = "Remember position", hint = "Resume where you left off") {
                    Switch(
                        checked = rememberPos,
                        onCheckedChange = { rememberPos = it; CinelabBridge.setPref(context, "remember_pos", it) },
                        colors = switchColors(),
                    )
                }
            }
        }

        // ── Subtitles ──
        item(key = "subtitles") {
            SettingsCard(title = "SUBTITLES", subtitle = "Subtitle appearance") {

                SettingsRow(label = "Size", hint = "Subtitle text size") {
                    SegmentedControl(
                        options = listOf("S", "M", "L", "XL"),
                        selectedIndex = subtitleSizeIndex,
                        onSelected = {
                            subtitleSizeIndex = it
                            CinelabBridge.setPrefString(context, "subtitle_size", it.toString())
                        },
                    )
                }

                SettingsRow(label = "Colour", hint = "Subtitle text colour") {
                    val subtitleColors = listOf(Color.White, Color(0xFFFBBF24), Color(0xFF34D399), Color(0xFF67E8F9))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        subtitleColors.forEachIndexed { index, color ->
                            val isSelected = index == subtitleColorIndex
                            Box(
                                modifier = Modifier
                                    .size(28.dp)
                                    .clip(CircleShape)
                                    .background(color)
                                    .then(
                                        if (isSelected) Modifier.border(3.dp, colors.background, CircleShape)
                                        else Modifier
                                    )
                                    .then(
                                        if (isSelected) Modifier.border(2.dp, colors.accent, CircleShape)
                                        else Modifier.border(1.dp, colors.borderSoft, CircleShape)
                                    )
                                    .clickable {
                                        subtitleColorIndex = index
                                        CinelabBridge.setPrefString(context, "subtitle_color", index.toString())
                                    },
                            )
                        }
                    }
                }
            }
        }

        // ── Explore & Tracking ──
        item(key = "explore") {
            SettingsCard(title = "EXPLORE & TRACKING", subtitle = "TMDB, Trakt, AnimeSkip") {

                SettingsRow(label = "TMDB API key", hint = "For Explore and recommendations") {
                    OutlinedTextField(
                        value = tmdbKey,
                        onValueChange = { tmdbKey = it; CinelabBridge.setPrefString(context, "tmdb_key", it) },
                        placeholder = { Text("Paste key…", fontSize = 11.sp) },
                        singleLine = true,
                        modifier = Modifier.width(180.dp),
                        colors = textFieldColors(),
                    )
                }

                SettingsRow(label = "Trakt scrobbling", hint = "Track watched episodes") {
                    Text(
                        text = "Coming soon",
                        fontSize = 10.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.textFaint,
                        letterSpacing = 0.4.sp,
                    )
                }
            }
        }

        // ── Extensions ──
        item(key = "extensions") {
            SettingsCard(title = "EXTENSIONS", subtitle = "Plugin management") {

                SettingsRow(label = "Auto-update on launch", hint = "Keep extensions current") {
                    Switch(
                        checked = autoUpdateExt,
                        onCheckedChange = { autoUpdateExt = it; CinelabBridge.setPref(context, "auto_update_plugins", it) },
                        colors = switchColors(),
                    )
                }

                SettingsRow(label = "jsDelivr proxy", hint = "Mirror GitHub-hosted repos") {
                    Switch(
                        checked = jsDelivrProxy,
                        onCheckedChange = { jsDelivrProxy = it; CinelabBridge.setKeyBool(context, "jsdelivr_proxy_key", it) },
                        colors = switchColors(),
                    )
                }

                SettingsRow(label = "Adult content (18+)", hint = "Show NSFW on supported extensions") {
                    Switch(
                        checked = nsfwEnabled,
                        onCheckedChange = {
                            nsfwEnabled = it
                            CinelabBridge.setPref(context, "enable_nsfw_on_providers_key", it)
                        },
                        colors = switchColors(),
                    )
                }
            }
        }

        // ── About ──
        item(key = "about") {
            SettingsCard(title = "ABOUT", subtitle = "Cinelab for Android") {

                SettingsRow(label = "Version", hint = null) {
                    Text(
                        text = com.lagradost.cloudstream3.BuildConfig.VERSION_NAME,
                        fontSize = 12.sp,
                        color = colors.textMuted,
                    )
                }

                SettingsRow(label = "Check for updates", hint = "v${CinelabBridge.getAppVersion(context)}") {
                    GhostButton(
                        text = "Check now",
                        onClick = {
                            try {
                                val currentVersion = CinelabBridge.getAppVersion(context)
                                android.widget.Toast.makeText(context, "Current version: $currentVersion\nOpening releases page...", android.widget.Toast.LENGTH_LONG).show()
                                val intent = Intent(Intent.ACTION_VIEW, Uri.parse("https://github.com/Su-borno7/Cinelab/releases"))
                                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                context.startActivity(intent)
                            } catch (_: Exception) { }
                        },
                        small = true,
                    )
                }

                SettingsRow(label = "Repository", hint = "Su-borno7/Cinelab") {
                    Box(
                        modifier = Modifier.clickable {
                            try {
                                val intent = Intent(Intent.ACTION_VIEW, Uri.parse("https://github.com/Su-borno7/Cinelab"))
                                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                context.startActivity(intent)
                            } catch (_: Exception) { }
                        },
                    ) {
                        Icon(
                            CinelabIcons.OpenInNew,
                            contentDescription = "Open",
                            tint = colors.accent,
                            modifier = Modifier.size(18.dp),
                        )
                    }
                }
            }
        }
    }
}

// ── Shared styling helpers ──

@Composable
private fun switchColors() = SwitchDefaults.colors(
    checkedThumbColor = LocalCinelabColors.current.accentContrast,
    checkedTrackColor = LocalCinelabColors.current.accent,
)

@Composable
private fun textFieldColors() = OutlinedTextFieldDefaults.colors(
    focusedBorderColor = LocalCinelabColors.current.accent,
    unfocusedBorderColor = LocalCinelabColors.current.border,
    focusedTextColor = LocalCinelabColors.current.text,
    unfocusedTextColor = LocalCinelabColors.current.text,
    cursorColor = LocalCinelabColors.current.accent,
)

// ── Layout components ──

@Composable
private fun SettingsCard(
    title: String,
    subtitle: String,
    content: @Composable ColumnScope.() -> Unit,
) {
    val colors = LocalCinelabColors.current
    val shape = RoundedCornerShape(CinelabThemeDefaults.cornerRadius)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.surface)
            .border(1.dp, colors.borderSoft, shape)
            .padding(horizontal = 20.dp, vertical = 18.dp),
    ) {
        Text(
            text = title,
            fontSize = 10.sp,
            fontWeight = FontWeight.ExtraBold,
            color = colors.accent,
            letterSpacing = 2.sp,
        )
        Spacer(Modifier.height(4.dp))
        Text(
            text = subtitle,
            fontSize = 13.sp,
            color = colors.text,
        )
        Spacer(Modifier.height(12.dp))
        content()
    }
}

@Composable
private fun SettingsRow(
    label: String,
    hint: String?,
    control: @Composable () -> Unit,
) {
    val colors = LocalCinelabColors.current

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = label,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = colors.text,
            )
            if (hint != null) {
                Spacer(Modifier.height(2.dp))
                Text(
                    text = hint,
                    fontSize = 10.sp,
                    color = colors.textFaint,
                    lineHeight = 14.sp,
                )
            }
        }
        Spacer(Modifier.width(14.dp))
        control()
    }

    // Thin separator line below each row (except the last, handled by card padding)
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(1.dp)
            .background(colors.borderSoft),
    )
}
