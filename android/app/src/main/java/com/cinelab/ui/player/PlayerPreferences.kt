package com.cinelab.ui.player

import android.content.Context
import androidx.preference.PreferenceManager

/** Persistent settings used by both the settings screen and the Compose player. */
internal class PlayerPreferences(context: Context) {
    private val prefs = PreferenceManager.getDefaultSharedPreferences(context.applicationContext)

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
