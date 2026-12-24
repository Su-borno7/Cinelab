package com.cinelab.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/* ═══════════ Cinelab — Netflix-style design system for Android ═══════════
   Mirrors the desktop app's CSS variables exactly:
   - True #141414 canvas, #181818–#2B2B2B elevated grays
   - White #FFF primary text, cinema red #E50914 accent
   - Flat fills, no grain, Inter typeface
   ═══════════════════════════════════════════════════════════════════════ */

// Cinema Red accent palette
val CinemaRed = Color(0xFFE50914)
val CinemaRedHover = Color(0xFFF40612)
val CinemaRedDark = Color(0xFFB81D24)
val CinemaRedSoft = Color(0x29E50914) // rgba(229, 9, 20, 0.16)

// Dark theme surfaces (Netflix "Premiere")
val DarkBg = Color(0xFF141414)
val DarkBgElev = Color(0xFF181818)
val DarkSurface = Color(0xFF1F1F1F)
val DarkSurface2 = Color(0xFF2B2B2B)
val DarkSurface3 = Color(0xFF3A3A3A)
val DarkBorder = Color(0xFF3A3A3A)
val DarkBorderSoft = Color(0xFF2B2B2B)
val DarkText = Color(0xFFFFFFFF)
val DarkTextMuted = Color(0xFFB3B3B3)
val DarkTextFaint = Color(0xFF808080)

// AMOLED
val AmoledBg = Color(0xFF000000)
val AmoledBgElev = Color(0xFF0B0B0B)
val AmoledSurface = Color(0xFF121212)
val AmoledSurface2 = Color(0xFF1C1C1C)
val AmoledBorder = Color(0xFF2A2A2A)

// Light theme (Linen)
val LightBg = Color(0xFFF3F3F4)
val LightBgElev = Color(0xFFFFFFFF)
val LightSurface = Color(0xFFFFFFFF)
val LightSurface2 = Color(0xFFE9E9EA)
val LightSurface3 = Color(0xFFDBDBDC)
val LightBorder = Color(0xFFD6D6D7)
val LightText = Color(0xFF141414)
val LightTextMuted = Color(0xFF5E5E5E)
val LightTextFaint = Color(0xFF8C8C8C)

// Status colors
val StatusOk = Color(0xFF46C783)
val StatusDanger = Color(0xFFE5484D)
val StatusWarn = Color(0xFFD9A03F)

// Accent swatches for user customization
val AccentSwatches = listOf(
    CinemaRed,
    CinemaRedDark,
    CinemaRedHover,
    StatusOk,
    Color(0xFF2EC4B6),
    Color(0xFFB388E8),
    Color(0xFFD6455B),
    Color(0xFFFFFFFF)
)

@Immutable
data class CinelabColors(
    val background: Color,
    val backgroundElevated: Color,
    val surface: Color,
    val surface2: Color,
    val surface3: Color,
    val border: Color,
    val borderSoft: Color,
    val text: Color,
    val textMuted: Color,
    val textFaint: Color,
    val accent: Color,
    val accentHover: Color,
    val accentSoft: Color,
    val accentContrast: Color,
    val ok: Color,
    val danger: Color,
    val warn: Color,
    val isLight: Boolean,
)

val DarkCinelabColors = CinelabColors(
    background = DarkBg,
    backgroundElevated = DarkBgElev,
    surface = DarkSurface,
    surface2 = DarkSurface2,
    surface3 = DarkSurface3,
    border = DarkBorder,
    borderSoft = DarkBorderSoft,
    text = DarkText,
    textMuted = DarkTextMuted,
    textFaint = DarkTextFaint,
    accent = CinemaRed,
    accentHover = CinemaRedHover,
    accentSoft = CinemaRedSoft,
    accentContrast = Color.White,
    ok = StatusOk,
    danger = StatusDanger,
    warn = StatusWarn,
    isLight = false,
)

val AmoledCinelabColors = DarkCinelabColors.copy(
    background = AmoledBg,
    backgroundElevated = AmoledBgElev,
    surface = AmoledSurface,
    surface2 = AmoledSurface2,
    border = AmoledBorder,
    borderSoft = AmoledSurface,
)

val LightCinelabColors = CinelabColors(
    background = LightBg,
    backgroundElevated = LightBgElev,
    surface = LightSurface,
    surface2 = LightSurface2,
    surface3 = LightSurface3,
    border = LightBorder,
    borderSoft = Color(0xFFE6E6E7),
    text = LightText,
    textMuted = LightTextMuted,
    textFaint = LightTextFaint,
    accent = CinemaRed,
    accentHover = CinemaRedDark,
    accentSoft = Color(0x21E50914),
    accentContrast = Color.White,
    ok = Color(0xFF1F7A4D),
    danger = Color(0xFFC03A3A),
    warn = Color(0xFF9A6B08),
    isLight = true,
)

val LocalCinelabColors = staticCompositionLocalOf { DarkCinelabColors }

/**
 * Shared [SnackbarHostState] provided by the app shell so any screen can
 * show confirmation or error messages via `LocalSnackbarHost.current`.
 */
val LocalSnackbarHost = androidx.compose.runtime.compositionLocalOf<androidx.compose.material3.SnackbarHostState> {
    error("No SnackbarHostState provided — wrap your content in CinelabNavShell")
}

enum class CinelabThemeMode { Netflix, AmoledBlack, LinenLight, FollowSystem }

@Composable
fun CinelabTheme(
    mode: CinelabThemeMode = CinelabThemeMode.Netflix,
    accent: Color = CinemaRed,
    content: @Composable () -> Unit,
) {
    val systemDark = isSystemInDarkTheme()
    val resolvedMode = if (mode == CinelabThemeMode.FollowSystem) {
        if (systemDark) CinelabThemeMode.Netflix else CinelabThemeMode.LinenLight
    } else mode

    val accentSoft = accent.copy(alpha = 0.16f)
    val colors = when (resolvedMode) {
        CinelabThemeMode.AmoledBlack -> AmoledCinelabColors.copy(accent = accent, accentSoft = accentSoft)
        CinelabThemeMode.LinenLight -> LightCinelabColors.copy(accent = accent, accentSoft = accentSoft)
        else -> DarkCinelabColors.copy(accent = accent, accentSoft = accentSoft)
    }

    val materialColors = if (colors.isLight) {
        lightColorScheme(
            primary = colors.accent,
            onPrimary = colors.accentContrast,
            background = colors.background,
            onBackground = colors.text,
            surface = colors.surface,
            onSurface = colors.text,
            surfaceVariant = colors.surface2,
            onSurfaceVariant = colors.textMuted,
            error = colors.danger,
        )
    } else {
        darkColorScheme(
            primary = colors.accent,
            onPrimary = colors.accentContrast,
            background = colors.background,
            onBackground = colors.text,
            surface = colors.surface,
            onSurface = colors.text,
            surfaceVariant = colors.surface2,
            onSurfaceVariant = colors.textMuted,
            error = colors.danger,
        )
    }

    CompositionLocalProvider(LocalCinelabColors provides colors) {
        MaterialTheme(
            colorScheme = materialColors,
            typography = CinelabTypography,
            content = content,
        )
    }
}

object CinelabThemeDefaults {
    val cornerRadius = 10.dp
    val cornerRadiusSm = 8.dp
    val pillRadius = 99.dp
}

// Typography matching desktop's Inter font (falls back to system sans-serif on Android)
val InterFont = FontFamily.Default // Will use system default; Inter can be bundled later

val CinelabTypography = Typography(
    displayLarge = TextStyle(fontFamily = InterFont, fontWeight = FontWeight.ExtraBold, fontSize = 40.sp, lineHeight = 44.sp),
    displayMedium = TextStyle(fontFamily = InterFont, fontWeight = FontWeight.Bold, fontSize = 32.sp, lineHeight = 36.sp),
    headlineLarge = TextStyle(fontFamily = InterFont, fontWeight = FontWeight.Bold, fontSize = 28.sp, lineHeight = 32.sp),
    headlineMedium = TextStyle(fontFamily = InterFont, fontWeight = FontWeight.Bold, fontSize = 24.sp, lineHeight = 28.sp),
    titleLarge = TextStyle(fontFamily = InterFont, fontWeight = FontWeight.Bold, fontSize = 20.sp, lineHeight = 24.sp),
    titleMedium = TextStyle(fontFamily = InterFont, fontWeight = FontWeight.SemiBold, fontSize = 16.sp, lineHeight = 20.sp),
    titleSmall = TextStyle(fontFamily = InterFont, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, lineHeight = 18.sp),
    bodyLarge = TextStyle(fontFamily = InterFont, fontWeight = FontWeight.Normal, fontSize = 15.sp, lineHeight = 22.sp),
    bodyMedium = TextStyle(fontFamily = InterFont, fontWeight = FontWeight.Normal, fontSize = 13.sp, lineHeight = 19.sp),
    bodySmall = TextStyle(fontFamily = InterFont, fontWeight = FontWeight.Normal, fontSize = 11.sp, lineHeight = 16.sp),
    labelLarge = TextStyle(fontFamily = InterFont, fontWeight = FontWeight.Bold, fontSize = 13.sp, lineHeight = 18.sp),
    labelMedium = TextStyle(fontFamily = InterFont, fontWeight = FontWeight.Bold, fontSize = 11.sp, lineHeight = 15.sp, letterSpacing = 0.3.sp),
    labelSmall = TextStyle(fontFamily = InterFont, fontWeight = FontWeight.ExtraBold, fontSize = 9.sp, lineHeight = 12.sp, letterSpacing = 1.4.sp),
)
