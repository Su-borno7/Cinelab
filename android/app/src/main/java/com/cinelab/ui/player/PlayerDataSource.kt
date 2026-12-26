package com.cinelab.ui.player

import android.content.Context
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource

/** Retain the HTTP headers for network streams while allowing Media3 to open local URIs. */
internal fun playerDataSourceFactory(
    context: Context,
    headers: Map<String, String>,
    referer: String,
): DefaultDataSource.Factory {
    val http = DefaultHttpDataSource.Factory().apply {
        val requestHeaders = headers.toMutableMap()
        if (referer.isNotEmpty()) requestHeaders["Referer"] = referer
        if (requestHeaders.isNotEmpty()) setDefaultRequestProperties(requestHeaders)
        setAllowCrossProtocolRedirects(true)
    }
    return DefaultDataSource.Factory(context.applicationContext, http)
}
