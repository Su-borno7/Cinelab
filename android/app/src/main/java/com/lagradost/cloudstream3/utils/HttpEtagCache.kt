package com.lagradost.cloudstream3.utils

import android.content.Context
import androidx.core.content.edit
import androidx.preference.PreferenceManager
import com.lagradost.cloudstream3.CloudStreamApp
import com.lagradost.cloudstream3.app
import java.io.File
import java.security.MessageDigest

/**
 * Minimal ETag / If-None-Match cache for unauthenticated api.github.com GET calls.
 *
 * GitHub's unauthenticated rate limit is 60 requests/hour/IP, and a 304 Not
 * Modified response does not consume that budget — so once a check has run,
 * repeated update checks are effectively free when nothing changed.
 *
 * The cache lives in a file under the app's cacheDir (one `.etag` and one
 * `.body` per endpoint URL, named by the URL's MD5), not in SharedPreferences:
 * release payloads can be hundreds of kilobytes and the default preference
 * store is committed to flash on every write. Any failure reading or writing
 * the files degrades silently to "no cache", matching a cold start.
 *
 * Only HTTP 2xx bodies are cached (with their ETag); anything else passes
 * through untouched so callers keep their existing error handling.
 */
object HttpEtagCache {
    private const val ETAG_KEY = "github_etag_%s"
    private const val BODY_KEY = "github_etag_body_%s"
    private const val CACHE_DIR = "http_etag"

    /** Body plus the HTTP status that produced it (304 = served from cache). */
    data class CachedResponse(val body: String, val code: Int)

    private fun cacheFile(context: Context?, url: String, suffix: String): File? =
        try {
            val dir = context?.cacheDir?.let { File(it, CACHE_DIR) } ?: return null
            if (!dir.isDirectory && !dir.mkdirs()) return null
            File(dir, "${md5(url)}.$suffix")
        } catch (_: Throwable) {
            null
        }

    private fun md5(value: String): String =
        MessageDigest.getInstance("MD5").digest(value.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }

    private fun readCache(file: File?): String? =
        try {
            if (file != null && file.isFile && file.length() > 0) file.readText() else null
        } catch (_: Throwable) {
            null
        }

    private fun writeCache(etagFile: File?, bodyFile: File?, etag: String, body: String) {
        try {
            etagFile?.writeText(etag)
            bodyFile?.writeText(body)
        } catch (_: Throwable) {
            // cache is best-effort; the next check simply re-fetches
        }
    }

    private fun clearCache(etagFile: File?, bodyFile: File?) {
        try {
            etagFile?.delete()
            bodyFile?.delete()
        } catch (_: Throwable) {
            // best-effort
        }
    }

    /**
     * Drop the legacy SharedPreferences entries for [url] (the releases payload used
     * to live there). Called whenever this cache is written so old installs stop
     * carrying the multi-hundred-kilobyte body in the preferences file.
     */
    private fun clearLegacyPrefs(context: Context?, url: String) {
        try {
            context?.let {
                PreferenceManager.getDefaultSharedPreferences(it).edit {
                    remove(ETAG_KEY.format(url))
                    remove(BODY_KEY.format(url))
                }
            }
        } catch (_: Throwable) {
            // best-effort
        }
    }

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
        val etagFile = cacheFile(context, url, "etag")
        val bodyFile = cacheFile(context, url, "body")
        val etag = readCache(etagFile)
        val cachedBody = readCache(bodyFile)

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
                writeCache(etagFile, bodyFile, newEtag, response.text)
                clearLegacyPrefs(context, url)
            } else {
                // GitHub may omit ETag on some endpoints; drop any stale cache
                clearCache(etagFile, bodyFile)
                clearLegacyPrefs(context, url)
            }
        }

        return CachedResponse(response.text, code)
    }
}
