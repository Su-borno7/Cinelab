package com.lagradost.cloudstream3.plugins

import android.content.Context
import androidx.preference.PreferenceManager
import com.lagradost.cloudstream3.R
import kotlinx.coroutines.CancellationException

internal object PluginUpdatePreferences {
    private const val LAST_CHECK = "plugin_update_check_last_key"
    private const val INTERVAL_MS = 3_600_000L
    fun isEnabled(context: Context): Boolean = PreferenceManager.getDefaultSharedPreferences(context)
        .getBoolean(context.getString(R.string.auto_update_plugins_key), true)
    fun setEnabled(context: Context, enabled: Boolean) {
        PreferenceManager.getDefaultSharedPreferences(context).edit()
            .putBoolean(context.getString(R.string.auto_update_plugins_key), enabled).apply()
    }
    fun isDue(context: Context, now: Long): Boolean {
        val last = PreferenceManager.getDefaultSharedPreferences(context).getLong(LAST_CHECK, 0L)
        return now - last > INTERVAL_MS || now < last
    }
    fun markSuccessful(context: Context, now: Long) {
        PreferenceManager.getDefaultSharedPreferences(context).edit().putLong(LAST_CHECK, now).apply()
    }
}

/** Preserve cancellation while isolating failures between independent plugins/repositories. */
internal suspend fun <T> updateAttempt(block: suspend () -> T, onFailure: (Exception) -> Unit): T? = try {
    block()
} catch (e: CancellationException) {
    throw e
} catch (e: Exception) {
    onFailure(e)
    null
}
