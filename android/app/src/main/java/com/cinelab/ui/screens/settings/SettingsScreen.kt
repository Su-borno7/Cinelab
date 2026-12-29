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
import com.cinelab.ui.player.PlayerPreferences
import com.cinelab.ui.player.SubtitleSize
import com.cinelab.ui.player.SubtitleColor
import com.cinelab.ui.components.*
import com.cinelab.ui.theme.AccentSwatches
import com.cinelab.ui.theme.CinelabThemeDefaults
import com.cinelab.ui.theme.LocalCinelabColors

@Composable
fun SettingsScreen(
    navController: NavHostController,
    onThemeChanged: (com.cinelab.ui.theme.CinelabThemeMode, Int) -> Unit = { _, _ -> },
    onCheckForUpdates: () -> Unit = {},
) {
    val colors = LocalCinelabColors.current
    val context = LocalContext.current

    // All settings backed by real storage
    var rememberPosition by remember { mutableStateOf(CinelabBridge.getPref(context, "remember_pos", true)) }
    var autoUpdateExt by remember { mutableStateOf(com.lagradost.cloudstream3.plugins.PluginUpdatePreferences.isEnabled(context)) }
    var jsDelivrProxy by remember { mutableStateOf(CinelabBridge.getKeyBool(context, "jsdelivr_proxy_key", false)) }
    var nsfwEnabled by remember { mutableStateOf(CinelabBridge.getPref(context, "enable_nsfw_on_providers_key", false)) }

    val playerPreferences = remember(context) { PlayerPreferences(context) }
    var subtitleSize by remember { mutableStateOf(playerPreferences.subtitleSize) }
    var subtitleColor by remember { mutableStateOf(playerPreferences.subtitleColor) }
    var skipIntroSeconds by remember { mutableIntStateOf(playerPreferences.skipIntroSeconds) }
    var autoNextEpisode by remember { mutableStateOf(playerPreferences.autoNextEpisode) }

    // Appearance settings
    var themeIndex by remember { mutableIntStateOf(CinelabBridge.getPrefString(context, "theme_mode", "0").toIntOrNull() ?: 0) }
    var accentIndex by remember { mutableIntStateOf(CinelabBridge.getPrefString(context, "accent_index", "0").toIntOrNull() ?: 0) }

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

                SettingsRow(label = "Reduce motion", hint = "Not available yet") {
                    UnavailableSetting()
                }
            }
        }

        // These preferences previously saved values but the Compose player did
        // not consume them. Avoid presenting them as working controls.
        item(key = "playback") {
            SettingsCard(title = "PLAYBACK", subtitle = "Player behaviour") {
                SettingsRow(label = "Skip intro duration", hint = "Used by the player’s manual skip button") {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        GhostButton(text = "−", small = true, onClick = {
                            skipIntroSeconds = (skipIntroSeconds - 5).coerceAtLeast(5)
                            playerPreferences.skipIntroSeconds = skipIntroSeconds
                        })
                        Text("${skipIntroSeconds}s", color = colors.text)
                        GhostButton(text = "+", small = true, onClick = {
                            skipIntroSeconds = (skipIntroSeconds + 5).coerceAtMost(300)
                            playerPreferences.skipIntroSeconds = skipIntroSeconds
                        })
                    }
                }
                SettingsRow(label = "Auto next episode", hint = "Show a countdown when an episode ends") {
                    Switch(checked = autoNextEpisode, onCheckedChange = {
                        autoNextEpisode = it; playerPreferences.autoNextEpisode = it
                    }, colors = switchColors())
                }
                SettingsRow(label = "Quality", hint = "Not available yet") { UnavailableSetting() }
                SettingsRow(label = "Remember playback position", hint = "Save and resume progress; existing progress is kept when off") {
                    Switch(checked = rememberPosition, onCheckedChange = {
                        rememberPosition = it
                        CinelabBridge.setPref(context, "remember_pos", it)
                    }, colors = switchColors())
                }
            }
        }
        item(key = "subtitles") {
            SettingsCard(title = "SUBTITLES", subtitle = "Subtitle appearance") {
                SettingsRow(label = "Subtitle size", hint = "Tap to change") {
                    GhostButton(text = subtitleSize.label, small = true, onClick = {
                        subtitleSize = SubtitleSize.entries[(subtitleSize.ordinal + 1) % SubtitleSize.entries.size]
                        playerPreferences.subtitleSize = subtitleSize
                    })
                }
                SettingsRow(label = "Subtitle colour", hint = "Tap to change") {
                    GhostButton(text = subtitleColor.label, small = true, onClick = {
                        subtitleColor = SubtitleColor.entries[(subtitleColor.ordinal + 1) % SubtitleColor.entries.size]
                        playerPreferences.subtitleColor = subtitleColor
                    })
                }
            }
        }

        // ── Explore & Tracking ──
        item(key = "explore") {
            SettingsCard(title = "EXPLORE & TRACKING", subtitle = "TMDB, Trakt, AnimeSkip") {

                SettingsRow(label = "TMDB Explore", hint = "Not available yet") { UnavailableSetting() }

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
                        onCheckedChange = { autoUpdateExt = it; com.lagradost.cloudstream3.plugins.PluginUpdatePreferences.setEnabled(context, it) },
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

                SettingsRow(label = "Adult content (18+)", hint = "Applies after restarting the app") {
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
                        onClick = onCheckForUpdates,
                        small = true,
                    )
                }

                Text(com.cinelab.ui.updates.UPDATE_CREDIT, color = colors.accent,
                    fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(vertical = 12.dp))

                SettingsRow(label = "Repository", hint = "Su-borno7/Cinelab") {
                    Box(
                        modifier = Modifier.clickable {
                            try {
                                val intent = Intent(Intent.ACTION_VIEW, Uri.parse("https://github.com/Su-borno7/Cinelab"))
                                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                context.startActivity(intent)
                            } catch (_: Exception) {
                                android.widget.Toast.makeText(context, "Unable to open the repository link.", android.widget.Toast.LENGTH_SHORT).show()
                            }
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
private fun UnavailableSetting() {
    Text("Coming soon", fontSize = 10.sp, color = LocalCinelabColors.current.textFaint)
}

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
