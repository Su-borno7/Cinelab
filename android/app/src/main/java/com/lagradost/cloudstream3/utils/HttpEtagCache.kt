package com.lagradost.cloudstream3.utils

import android.content.Context
import androidx.core.content.edit
import androidx.preference.PreferenceManager
import com.lagradost.cloudstream3.CloudStreamApp
import com.lagradost.cloudstream3.app

/**
 * Minimal ETag / If-None-Match cache for unauthenticated api.github.com GET calls.
 *
 * GitHub's unauthenticated rate limit is 60 requests/hour/IP, and a 304 Not
 * Modified response does not consume that budget — so once a check has run,
 * repeated update checks are effectively free when nothing changed.
 *
 * Cached per endpoint URL in the default shared preferences store. Only HTTP 2xx
 * bodies are cached (with their ETag); anything else passes through untouched so
 * callers keep their existing error handling.
 */
object HttpEtagCache {
    private const val ETAG_KEY = "github_etag_%s"
    private const val BODY_KEY = "github_etag_body_%s"

    /** Body plus the HTTP status that produced it (304 = served from cache). */
    data class CachedResponse(val body: String, val code: Int)

    private fun prefs(context: Context?) =
        context?.let { PreferenceManager.getDefaultSharedPreferences(it) }

    /**
     * GET [url] with If-None-Match when a cached ETag exists. Returns the fresh
     * body for HTTP 2xx, the cached body for HTTP 304, or the raw response body
     * for any other status (so error paths still see the real payload/status).
     * Transport failures propagate like a normal [app] call.
     */
    suspend fun get(
        url: String,
        headers: Map<String, String>,
        context: Context? = CloudStreamApp.context,
    ): CachedResponse {
        val preferences = prefs(context)
        val etag = preferences?.getString(ETAG_KEY.format(url), null)
        val cachedBody = preferences?.getString(BODY_KEY.format(url), null)

        val conditionalHeaders =
            if (!etag.isNullOrBlank() && !cachedBody.isNullOrBlank()) {
                headers + ("If-None-Match" to etag)
            } else {
                headers
            }

        val response = app.get(url, headers = conditionalHeaders)
        val code = response.code

        if (code == 304) {
            // Served from cache; if we somehow have no cached body, surface the
            // (empty) 304 so the callers' error handling kicks in with the status.
            return CachedResponse(cachedBody ?: response.text, code)
        }

        if (code in 200..299) {
            val newEtag = response.headers["ETag"]
            if (!newEtag.isNullOrBlank()) {
                preferences?.edit {
                    putString(ETAG_KEY.format(url), newEtag)
                    putString(BODY_KEY.format(url), response.text)
                }
            } else {
                // GitHub may omit ETag on some endpoints; drop any stale cache
                preferences?.edit {
                    remove(ETAG_KEY.format(url))
                    remove(BODY_KEY.format(url))
                }
            }
        }

        return CachedResponse(response.text, code)
    }
}
