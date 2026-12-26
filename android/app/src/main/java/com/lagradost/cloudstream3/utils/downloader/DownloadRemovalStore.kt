package com.lagradost.cloudstream3.utils.downloader

import android.content.Context

/** Hides orphan download headers without deleting metadata used by legacy watch history. */
internal object DownloadRemovalStore {
    private const val PREFS = "cinelab_hidden_download_headers"
    fun isHidden(context: Context, parentId: Int): Boolean =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(parentId.toString(), false)
    fun hide(context: Context, parentId: Int) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(parentId.toString(), true).apply()
    }
    fun unhide(context: Context, parentId: Int) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(parentId.toString()).apply()
    }
}
