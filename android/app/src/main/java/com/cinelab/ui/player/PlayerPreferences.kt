package com.cinelab.ui.player

import android.content.Context
import androidx.preference.PreferenceManager

/** Persistent settings used by both the settings screen and the Compose player. */
internal class PlayerPreferences(context: Context) {
    private val prefs = PreferenceManager.getDefaultSharedPreferences(context.applicationContext)

    var playPreRollIntro: Boolean
        get() = prefs.getBoolean("cinelab_play_preroll_intro", true)
        set(value) { prefs.edit().putBoolean("cinelab_play_preroll_intro", value).apply() }

    var autoNextEpisode: Boolean
        get() = prefs.getBoolean("cinelab_auto_next_episode", true)
        set(value) { prefs.edit().putBoolean("cinelab_auto_next_episode", value).apply() }

    var subtitleSize: SubtitleSize
        get() = SubtitleSize.entries.firstOrNull { it.name == prefs.getString("cinelab_subtitle_size", null) } ?: SubtitleSize.MEDIUM
        set(value) { prefs.edit().putString("cinelab_subtitle_size", value.name).apply() }

    var subtitleColor: SubtitleColor
        get() = SubtitleColor.entries.firstOrNull { it.name == prefs.getString("cinelab_subtitle_color", null) } ?: SubtitleColor.WHITE
        set(value) { prefs.edit().putString("cinelab_subtitle_color", value.name).apply() }
}

internal enum class SubtitleSize(val label: String, val fraction: Float) {
    SMALL("Small", 0.042f), MEDIUM("Medium", 0.0533f), LARGE("Large", 0.068f),
}

internal enum class SubtitleColor(val label: String, val argb: Int) {
    WHITE("White", android.graphics.Color.WHITE), YELLOW("Yellow", android.graphics.Color.YELLOW),
    CYAN("Cyan", android.graphics.Color.CYAN),
}

internal fun seekForwardTarget(positionMs: Long, durationMs: Long, seconds: Int): Long {
    val start = positionMs.coerceAtLeast(0)
    val offset = seconds.coerceIn(5, 300) * 1000L
    val target = if (start > Long.MAX_VALUE - offset) Long.MAX_VALUE else start + offset
    return if (durationMs > 0) target.coerceAtMost(durationMs) else target
}

/** Countdown only starts once for an ended episode with a known successor. */
internal fun shouldStartAutoNext(ended: Boolean, isEpisode: Boolean, enabled: Boolean,
                                 hasNext: Boolean, panelOpen: Boolean, cancelled: Boolean,
                                 alreadyDispatched: Boolean): Boolean =
    ended && isEpisode && enabled && hasNext && !panelOpen && !cancelled && !alreadyDispatched

internal fun nextCountdownSecond(seconds: Int): Int = (seconds - 1).coerceAtLeast(0)

internal fun shouldPlayPreRollIntro(enabled: Boolean, resumePositionMs: Long, autoNext: Boolean,
                                   retryOrFallback: Boolean, alreadyShown: Boolean): Boolean =
    enabled && resumePositionMs <= 0L && !autoNext && !retryOrFallback && !alreadyShown
