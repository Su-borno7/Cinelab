package com.lagradost.cloudstream3.plugins

import android.content.Context

/** Unlisted paths remain enabled, preserving existing installations on upgrade. */
internal class PluginEnablement(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("cinelab_plugin_enablement", Context.MODE_PRIVATE)
    fun isEnabled(path: String): Boolean = prefs.getBoolean(path, true)
    fun setEnabled(path: String, enabled: Boolean): Boolean =
        prefs.edit().putBoolean(path, enabled).commit()
    fun forget(path: String): Boolean = prefs.edit().remove(path).commit()
}
