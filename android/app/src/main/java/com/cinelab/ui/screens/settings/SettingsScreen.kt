package com.cinelab.ui.screens.settings

import com.cinelab.ui.theme.CinelabIcons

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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavHostController
import com.cinelab.ui.bridge.CinelabBridge
import com.cinelab.ui.components.*
import androidx.compose.ui.platform.LocalContext
import com.cinelab.ui.theme.AccentSwatches
import com.cinelab.ui.theme.CinelabThemeDefaults
import com.cinelab.ui.theme.CinelabThemeMode
import com.cinelab.ui.theme.LocalCinelabColors

/**
 * Settings screen matching the desktop's #screen-settings:
 * - Card grid layout with grouped settings
 * - Appearance (theme, accent, reduce motion)
 * - Playback (quality, skip intro, autoplay, remember position)
 * - Subtitles (size, color)
 * - Downloads (folder, quality)
 * - Explore & tracking (TMDB key, Trakt, AnimeSkip)
 * - Extensions (auto-update, jsDelivr proxy)
 * - About
 */
@Composable
fun SettingsScreen(navController: NavHostController) {
    val colors = LocalCinelabColors.current

    val context = LocalContext.current
    var autoplayEnabled by remember { mutableStateOf(CinelabBridge.getPref(context, "autoplay_next_key", true)) }
    var rememberPos by remember { mutableStateOf(CinelabBridge.getPref(context, "remember_pos", true)) }
    var autoUpdateExt by remember { mutableStateOf(CinelabBridge.getPref(context, "auto_update_plugins", true)) }
    var jsDelivrProxy by remember { mutableStateOf(CinelabBridge.getKeyBool(context, "jsdelivr_proxy_key", false)) }
    var tmdbKey by remember { mutableStateOf(CinelabBridge.getPrefString(context, "tmdb_key", "")) }
    var reduceMotion by remember { mutableStateOf(CinelabBridge.getPref(context, "reduce_motion", false)) }
    var skipIntro by remember { mutableStateOf(CinelabBridge.getPrefString(context, "skip_intro_seconds", "85")) }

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

        // Appearance
        item(key = "appearance") {
            SettingsCard(
                title = "APPEARANCE",
                subtitle = "Look & feel",
            ) {
                SettingsRow(
                    label = "Theme",
                    hint = "Choose the overalllook",
                ) {
                    SegmentedControl(
                        options = listOf("Netflix", "AMOLED", "Light"),
                        selectedIndex = 0,
                        onSelected = { /* Change theme */ },
                    )
                }

                SettingsRow(
                    label = "Accent colour",
                    hint = "Brand highlight",
                ) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        AccentSwatches.take(6).forEachIndexed { index, color ->
                            Box(
                                modifier = Modifier
                                    .size(28.dp)
                                    .clip(CircleShape)
                                    .background(color)
                                    .border(
                                        2.dp,
                                        if (index == 0) colors.background else Color.Transparent,
                                        CircleShape,
                                    )
                                    .border(
                                        2.dp,
                                        if (index == 0) colors.accent else Color.Transparent,
                                        CircleShape,
                                    )
                                    .clickable { /* Select accent */ },
                            )
                        }
                    }
                }

                SettingsRow(
                    label = "Reduce motion",
                    hint = "Minimise animations",
                ) {
                    Switch(
                        checked = reduceMotion,
                        onCheckedChange = { reduceMotion = it; CinelabBridge.setPref(context, "reduce_motion", it) },
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = colors.accentContrast,
                            checkedTrackColor = colors.accent,
                        ),
                    )
                }
            }
        }

        // Playback
        item(key = "playback") {
            SettingsCard(
                title = "PLAYBACK",
                subtitle = "Player behaviour",
            ) {
                SettingsRow(
                    label = "Default quality",
                    hint = "Auto / Highest / Lowest",
                ) {
                    SegmentedControl(
                        options = listOf("Auto", "High", "Low"),
                        selectedIndex = 0,
                        onSelected = { /* Change quality */ },
                    )
                }

                SettingsRow(
                    label = "Skip intro (seconds)",
                    hint = "Auto-seek at episode start",
                ) {
                    OutlinedTextField(
                        value = skipIntro,
                        onValueChange = { skipIntro = it; CinelabBridge.setPrefString(context, "skip_intro_seconds", it) },
                        singleLine = true,
                        modifier = Modifier.width(84.dp),
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedBorderColor = colors.accent,
                            unfocusedBorderColor = colors.border,
                            focusedTextColor = colors.text,
                            unfocusedTextColor = colors.text,
                        ),
                    )
                }

                SettingsRow(
                    label = "Autoplay next episode",
                    hint = "Start next on ended",
                ) {
                    Switch(
                        checked = autoplayEnabled,
                        onCheckedChange = { autoplayEnabled = it; CinelabBridge.setPref(context, "autoplay_next_key", it) },
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = colors.accentContrast,
                            checkedTrackColor = colors.accent,
                        ),
                    )
                }

                SettingsRow(
                    label = "Remember position",
                    hint = "Resume where you left off",
                ) {
                    Switch(
                        checked = rememberPos,
                        onCheckedChange = { rememberPos = it; CinelabBridge.setPref(context, "remember_pos", it) },
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = colors.accentContrast,
                            checkedTrackColor = colors.accent,
                        ),
                    )
                }
            }
        }

        // Subtitles
        item(key = "subtitles") {
            SettingsCard(
                title = "SUBTITLES",
                subtitle = "WebVTT tracks",
            ) {
                SettingsRow(
                    label = "Size",
                    hint = "Subtitle text size",
                ) {
                    SegmentedControl(
                        options = listOf("S", "M", "L", "XL"),
                        selectedIndex = 1,
                        onSelected = { /* Change size */ },
                    )
                }

                SettingsRow(
                    label = "Colour",
                    hint = "Subtitle text colour",
                ) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf(Color.White, Color(0xFFFBBF24), Color(0xFF34D399), Color(0xFF67E8F9)).forEachIndexed { index, color ->
                            Box(
                                modifier = Modifier
                                    .size(28.dp)
                                    .clip(CircleShape)
                                    .background(color)
                                    .border(
                                        2.dp,
                                        if (index == 0) colors.accent else Color.Transparent,
                                        CircleShape,
                                    )
                                    .clickable { /* Select color */ },
                            )
                        }
                    }
                }
            }
        }

        // Explore & tracking
        item(key = "explore") {
            SettingsCard(
                title = "EXPLORE & TRACKING",
                subtitle = "TMDB, Trakt, AnimeSkip",
            ) {
                SettingsRow(
                    label = "TMDB API key",
                    hint = "For Explore and recommendations",
                ) {
                    OutlinedTextField(
                        value = tmdbKey,
                        onValueChange = { tmdbKey = it; CinelabBridge.setPrefString(context, "tmdb_key", it) },
                        placeholder = { Text("Paste key…", fontSize = 11.sp) },
                        singleLine = true,
                        modifier = Modifier.width(180.dp),
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedBorderColor = colors.accent,
                            unfocusedBorderColor = colors.border,
                            focusedTextColor = colors.text,
                            unfocusedTextColor = colors.text,
                        ),
                    )
                }

                SettingsRow(
                    label = "Trakt scrobbling",
                    hint = "Track watched episodes",
                ) {
                    GhostButton(
                        text = "Sign in",
                        onClick = { /* Trakt auth */ },
                        small = true,
                    )
                }
            }
        }

        // Extensions
        item(key = "extensions") {
            SettingsCard(
                title = "EXTENSIONS",
                subtitle = "Plugin management",
            ) {
                SettingsRow(
                    label = "Auto-update on launch",
                    hint = "Keep extensions current",
                ) {
                    Switch(
                        checked = autoUpdateExt,
                        onCheckedChange = { autoUpdateExt = it; CinelabBridge.setPref(context, "auto_update_plugins", it) },
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = colors.accentContrast,
                            checkedTrackColor = colors.accent,
                        ),
                    )
                }

                SettingsRow(
                    label = "jsDelivr proxy",
                    hint = "Mirror GitHub-hosted repos",
                ) {
                    Switch(
                        checked = jsDelivrProxy,
                        onCheckedChange = { jsDelivrProxy = it; CinelabBridge.setKeyBool(context, "jsdelivr_proxy_key", it) },
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = colors.accentContrast,
                            checkedTrackColor = colors.accent,
                        ),
                    )
                }
            }
        }

        // About
        item(key = "about") {
            SettingsCard(
                title = "ABOUT",
                subtitle = "Cinelab for Android",
            ) {
                SettingsRow(
                    label = "Version",
                    hint = null,
                ) {
                    Text(
                        text = com.lagradost.cloudstream3.BuildConfig.VERSION_NAME,
                        fontSize = 12.sp,
                        color = colors.textMuted,
                    )
                }

                SettingsRow(
                    label = "Check for updates",
                    hint = "GitHub releases",
                ) {
                    GhostButton(
                        text = "Check now",
                        onClick = { /* Check updates */ },
                        small = true,
                    )
                }

                SettingsRow(
                    label = "Repository",
                    hint = "Su-borno7/Cinelab",
                ) {
                    Icon(
                        CinelabIcons.OpenInNew,
                        contentDescription = "Open",
                        tint = colors.textMuted,
                        modifier = Modifier.size(16.dp),
                    )
                }
            }
        }
    }
}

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
        Spacer(Modifier.height(8.dp))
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
            .padding(vertical = 10.dp)
            .border(
                width = 1.dp,
                color = colors.borderSoft,
                shape = RoundedCornerShape(0.dp),
            )
            .padding(top = 10.dp),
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
                Spacer(Modifier.height(3.dp))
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
}
