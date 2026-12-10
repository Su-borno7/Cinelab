package com.lagradost.cloudstream3.utils

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager.NameNotFoundException
import android.net.Uri
import android.util.Log
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.content.edit
import androidx.preference.PreferenceManager
import com.fasterxml.jackson.annotation.JsonProperty
import com.lagradost.cloudstream3.BuildConfig
import com.lagradost.cloudstream3.CommonActivity.showToast
import com.lagradost.cloudstream3.MainActivity.Companion.deleteFileOnExit
import com.lagradost.cloudstream3.R
import com.lagradost.cloudstream3.app
import com.lagradost.cloudstream3.mvvm.logError
import com.lagradost.cloudstream3.mvvm.safe
import com.lagradost.cloudstream3.services.PackageInstallerService
import com.lagradost.cloudstream3.utils.AppContextUtils.setDefaultFocus
import com.lagradost.cloudstream3.utils.AppUtils.parseJson
import com.lagradost.cloudstream3.utils.Coroutines.ioSafe
import com.lagradost.cloudstream3.utils.GitInfo.currentCommitHash
import com.lagradost.cloudstream3.utils.HttpEtagCache
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import okio.BufferedSink
import okio.buffer
import okio.sink
import java.io.BufferedReader
import java.io.File
import java.io.IOException
import java.io.InputStreamReader

object InAppUpdater {
    private const val GITHUB_USER_NAME = "Su-borno7"
    private const val GITHUB_REPO = "Cinelab"

    private const val PRERELEASE_PACKAGE_NAME = "com.cinelab.app.prerelease"
    private const val LOG_TAG = "InAppUpdater"

    /** Public result of an update check (used by automatic and manual call sites). */
    enum class UpdateCheckResult { FOUND, UP_TO_DATE, FAILED }

    /** Throttle key shared with MainActivity's once-a-day gate for automatic checks. */
    const val APP_UPDATE_CHECK_LAST_KEY = "app_update_check_last_key"

    /** Accept APK assets by content type, or by file name for hand-uploaded releases. */
    fun isApkAsset(contentType: String?, name: String?, expectedContentType: String = "application/vnd.android.package-archive"): Boolean =
        (contentType != null && contentType == expectedContentType) ||
            (name != null && name.endsWith(".apk", ignoreCase = true))

    @Serializable
    private data class GithubAsset(
        @JsonProperty("name") @SerialName("name") val name: String,
        @JsonProperty("size") @SerialName("size") val size: Int, // Size in bytes
        @JsonProperty("browser_download_url") @SerialName("browser_download_url") val browserDownloadUrl: String,
        @JsonProperty("content_type") @SerialName("content_type") val contentType: String, // application/vnd.android.package-archive
    )

    @Serializable
    private data class GithubRelease(
        @JsonProperty("tag_name") @SerialName("tag_name") val tagName: String, // Version code
        @JsonProperty("body") @SerialName("body") val body: String? = null, // Description, may be null
        @JsonProperty("assets") @SerialName("assets") val assets: List<GithubAsset>,
        @JsonProperty("target_commitish") @SerialName("target_commitish") val targetCommitish: String, // Branch
        @JsonProperty("prerelease") @SerialName("prerelease") val prerelease: Boolean,
        @JsonProperty("node_id") @SerialName("node_id") val nodeId: String,
    )

    @Serializable
    private data class GithubObject(
        @JsonProperty("sha") @SerialName("sha") val sha: String, // SHA-256 hash
        @JsonProperty("type") @SerialName("type") val type: String,
        @JsonProperty("url") @SerialName("url") val url: String,
    )

    @Serializable
    private data class GithubTag(
        @JsonProperty("object") @SerialName("object") val githubObject: GithubObject,
    )

    @Serializable
    private data class Update(
        @JsonProperty("shouldUpdate") @SerialName("shouldUpdate") val shouldUpdate: Boolean,
        @JsonProperty("updateURL") @SerialName("updateURL") val updateURL: String?,
        @JsonProperty("updateVersion") @SerialName("updateVersion") val updateVersion: String?,
        @JsonProperty("changelog") @SerialName("changelog") val changelog: String?,
        @JsonProperty("updateNodeId") @SerialName("updateNodeId") val updateNodeId: String?,
    )

    /**
     * @return the [Update] on a completed check (possibly "no update"), or null
     *   when the check could not run (network/parse/auth failure). Callers must
     *   not advance any throttle on failure.
     */
    private suspend fun Activity.getAppUpdate(installPrerelease: Boolean): Update? {
        return try {
            when {
                // No updates on debug version
                BuildConfig.DEBUG -> Update(false, null, null, null, null)
                BuildConfig.FLAVOR == "prerelease" || installPrerelease -> getPreReleaseUpdate()
                else -> getReleaseUpdate()
            }
        } catch (e: Exception) {
            Log.e(LOG_TAG, "Update check failed: ${e.message}", e)
            null
        }
    }

    private suspend fun Activity.getReleaseUpdate(): Update {
        val url = "https://api.github.com/repos/$GITHUB_USER_NAME/$GITHUB_REPO/releases"
        val headers = mapOf("Accept" to "application/vnd.github.v3+json")
        val cached = HttpEtagCache.get(url, headers, this)
        if (cached.code !in 200..299 && cached.code != 304) {
            Log.e(LOG_TAG, "GitHub releases check returned HTTP ${cached.code}")
        }
        val releasesArray = try {
            parseJson<Array<GithubRelease>>(cached.body).toList()
        } catch (e: Exception) {
            // Rate limiting (HTTP 403/429) answers with a JSON *object*, not an array;
            // log and fail the check so the auto-update throttle is not advanced
            Log.e(LOG_TAG, "Releases response was not a JSON array (HTTP ${cached.code}): ${e.message}")
            throw IllegalStateException("GitHub releases check failed (HTTP ${cached.code})")
        }
        val response = releasesArray

        val versionRegex = Regex("""(\d+)\.(\d+)\.(\d+)""")
        val versionRegexLocal = versionRegex
        fun apkVersionOf(name: String?): Int? = name?.let {
            versionRegex.find(it)?.groupValues?.let {
                it[1].toInt() * 100_000_000 + it[2].toInt() * 10_000 + it[3].toInt()
            }
        }
        // Only non-prerelease releases that actually carry a parseable APK asset are
        // eligible; the APK asset drives the ordering (highest version wins).
        val foundList = response.filter { rel ->
            !rel.prerelease
        }.mapNotNull { release ->
            val apk = release.assets.filter { isApkAsset(it.contentType, it.name) }
                .maxByOrNull { apkVersionOf(it.name) ?: -1 } ?: return@mapNotNull null
            val v = apkVersionOf(apk.name) ?: return@mapNotNull null
            release to (apk to v)
        }.sortedBy { (_, apkAndVersion) -> apkAndVersion.second }

        val foundEntry = foundList.lastOrNull()
        val found = foundEntry?.first
        val foundAsset = foundEntry?.second?.first
        val foundVersion = foundAsset?.name?.let { versionRegex.find(it) }

        if (foundVersion == null) {
            return Update(false, null, null, null, null)
        }

        val currentVersion = packageName?.let {
            packageManager.getPackageInfo(it, 0)
        }

        val shouldUpdate = if (foundAsset.browserDownloadUrl.isBlank()) {
            false
        } else {
            val currentCode = currentVersion?.versionName?.let { versionName ->
                versionRegexLocal.find(versionName)?.groupValues?.let {
                    it[1].toInt() * 100_000_000 + it[2].toInt() * 10_000 + it[3].toInt()
                }
            }
            val foundCode = foundVersion.groupValues.let {
                it[1].toInt() * 100_000_000 + it[2].toInt() * 10_000 + it[3].toInt()
            }
            currentCode?.let { it < foundCode } ?: false
        }

        return Update(
            shouldUpdate,
            foundAsset.browserDownloadUrl,
            foundVersion.groupValues[0],
            found?.body,
            found?.nodeId
        )
    }

    private suspend fun Activity.getPreReleaseUpdate(): Update {
        val tagUrl =
            "https://api.github.com/repos/$GITHUB_USER_NAME/$GITHUB_REPO/git/ref/tags/pre-release"
        val releaseUrl = "https://api.github.com/repos/$GITHUB_USER_NAME/$GITHUB_REPO/releases"
        val headers = mapOf("Accept" to "application/vnd.github.v3+json")
        val cached = HttpEtagCache.get(releaseUrl, headers, this)
        if (cached.code !in 200..299 && cached.code != 304) {
            Log.e(LOG_TAG, "GitHub releases check returned HTTP ${cached.code}")
        }
        val response = try {
            parseJson<Array<GithubRelease>>(cached.body).toList()
        } catch (e: Exception) {
            // Rate limiting (HTTP 403/429) answers with a JSON *object*, not an array;
            // log and fail the check so the auto-update throttle is not advanced
            Log.e(LOG_TAG, "Releases response was not a JSON array (HTTP ${cached.code}): ${e.message}")
            throw IllegalStateException("GitHub releases check failed (HTTP ${cached.code})")
        }

        val found = response.lastOrNull { rel ->
            rel.prerelease || rel.tagName == "pre-release"
        }

        val foundAsset = found?.assets?.filter { isApkAsset(it.contentType, it.name) }?.getOrNull(0)

        if (foundAsset == null) {
            return Update(false, null, null, null, null)
        }

        val tagResponse = parseJson<GithubTag>(app.get(tagUrl, headers = headers).text)
        val updateCommitHash = tagResponse.githubObject.sha.trim().take(7)
        Log.d(LOG_TAG, "Fetched GitHub tag: $updateCommitHash")

        return Update(
            currentCommitHash() != updateCommitHash,
            foundAsset.browserDownloadUrl,
            updateCommitHash,
            found?.body,
            found?.nodeId
        )
    }

    private val updateLock = Mutex()

    private suspend fun Activity.downloadUpdate(url: String): Boolean {
        try {
            Log.d(LOG_TAG, "Downloading update: $url")
            val appUpdateName = "Cinelab"
            val appUpdateSuffix = "apk"

            // Delete all old updates
            this.cacheDir.listFiles()?.filter {
                it.name.startsWith(appUpdateName) && it.extension == appUpdateSuffix
            }?.forEach { deleteFileOnExit(it) }

            val downloadedFile = File.createTempFile(appUpdateName, ".$appUpdateSuffix")
            val sink: BufferedSink = downloadedFile.sink().buffer()

            updateLock.withLock {
                sink.writeAll(app.get(url).body.source())
                sink.close()
                openApk(this, Uri.fromFile(downloadedFile))
            }

            return true
        } catch (e: Exception) {
            logError(e)
            return false
        }
    }

    private fun openApk(context: Context, uri: Uri) = safe {
        val path = uri.path ?: return@safe
        val contentUri = FileProvider.getUriForFile(
            context, BuildConfig.APPLICATION_ID + ".provider", File(path)
        )
        val installIntent = Intent(Intent.ACTION_VIEW).apply {
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP)
            putExtra(Intent.EXTRA_NOT_UNKNOWN_SOURCE, true)
            data = contentUri
        }
        context.startActivity(installIntent)
    }

    fun Activity.installPreReleaseIfNeeded() = ioSafe {
        val isInstalled = try {
            packageManager.getPackageInfo(PRERELEASE_PACKAGE_NAME, 0)
            true
        } catch (_: NameNotFoundException) {
            false
        }

        if (isInstalled) {
            showToast(R.string.prerelease_already_installed)
        } else if (runAutoUpdate(checkAutoUpdate = false, installPrerelease = true) != UpdateCheckResult.FOUND) {
            showToast(R.string.prerelease_install_failed)
        }
    }


    /**
     * Checks GitHub for a newer release and, when found, shows the update dialog.
     *
     * @param checkAutoUpdate if the update check was launched automatically
     * @param installPrerelease if we want to install the pre-release version
     * @return [UpdateCheckResult.FOUND] when the update dialog was shown,
     *   [UpdateCheckResult.UP_TO_DATE] when the check completed with nothing new,
     *   [UpdateCheckResult.FAILED] when the check could not run (network/parse/auth).
     *   Automatic checks advance the once-a-day throttle only on a completed check —
     *   a failure leaves the window open so the next launch can try again.
     */
    suspend fun Activity.runAutoUpdate(
        checkAutoUpdate: Boolean = true, installPrerelease: Boolean = false
    ): UpdateCheckResult {
        val settingsManager = PreferenceManager.getDefaultSharedPreferences(this)
        val autoUpdateEnabled =
            settingsManager.getBoolean(getString(R.string.auto_update_key), true)
        if (checkAutoUpdate && !autoUpdateEnabled) {
            return UpdateCheckResult.UP_TO_DATE
        }

        val update = getAppUpdate(installPrerelease)
        if (update == null) {
            if (!checkAutoUpdate) {
                runOnUiThread { showToast(R.string.update_check_failed, Toast.LENGTH_SHORT) }
            }
            return UpdateCheckResult.FAILED
        }
        // Only a completed check advances the once-a-day window for automatic checks
        if (checkAutoUpdate) {
            settingsManager.edit {
                putLong(APP_UPDATE_CHECK_LAST_KEY, System.currentTimeMillis())
            }
        }
        if (!update.shouldUpdate || update.updateURL == null) {
            return UpdateCheckResult.UP_TO_DATE
        }

        // Check if update should be skipped
        val updateNodeId = settingsManager.getString(
            getString(R.string.skip_update_key), ""
        )

        // Skips the update if its an automatic update and the update is skipped
        // This allows updating manually
        if (update.updateNodeId.equals(updateNodeId) && checkAutoUpdate) {
            return UpdateCheckResult.UP_TO_DATE
        }

        runOnUiThread {
            safe {
                val currentVersion = packageName?.let {
                    packageManager.getPackageInfo(it, 0)
                }

                val builder = AlertDialog.Builder(this, R.style.AlertDialogCustom)
                builder.setTitle(
                    getString(R.string.new_update_format).format(
                        currentVersion?.versionName, update.updateVersion
                    )
                )

                val logRegex = Regex("\\[(.*?)]\\((.*?)\\)")
                val sanitizedChangelog = update.changelog?.replace(logRegex) { matchResult ->
                    matchResult.groupValues[1]
                } // Sanitized because it looks cluttered

                builder.setMessage(sanitizedChangelog)
                builder.apply {
                    setPositiveButton(R.string.update) { _, _ ->
                        // Forcefully start any delayed installations
                        if (ApkInstaller.delayedInstaller?.startInstallation() == true) return@setPositiveButton

                        showToast(R.string.download_started, Toast.LENGTH_LONG)

                        // Check if the setting hasn't been changed
                        if (settingsManager.getInt(
                                getString(R.string.apk_installer_key), -1
                            ) == -1
                        ) {
                            // Set to legacy installer if using MIUI
                            if (isMiUi()) {
                                settingsManager.edit {
                                    putInt(getString(R.string.apk_installer_key), 1)
                                }
                            }
                        }

                        val currentInstaller = settingsManager.getInt(
                            getString(R.string.apk_installer_key), 1
                        )

                        when (currentInstaller) {
                            // New method
                            0 -> {
                                val intent = PackageInstallerService.Companion.getIntent(
                                    this@runAutoUpdate, update.updateURL
                                )
                                ContextCompat.startForegroundService(
                                    this@runAutoUpdate, intent
                                )
                            }
                            // Legacy
                            1 -> {
                                ioSafe {
                                    if (!downloadUpdate(update.updateURL)) {
                                        runOnUiThread {
                                            showToast(
                                                R.string.download_failed, Toast.LENGTH_LONG
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }

                    setNegativeButton(R.string.update_later) { _, _ -> }

                    if (checkAutoUpdate) {
                        setNeutralButton(R.string.skip_update) { _, _ ->
                            settingsManager.edit {
                                putString(
                                    getString(R.string.skip_update_key), update.updateNodeId ?: ""
                                )
                            }
                        }
                    }
                }
                builder.show().setDefaultFocus()
            }
        }
        return UpdateCheckResult.FOUND
    }

    private fun isMiUi(): Boolean = !getSystemProperty("ro.miui.ui.version.name").isNullOrEmpty()

    private fun getSystemProperty(propName: String): String? = try {
        val p = Runtime.getRuntime().exec("getprop $propName")
        BufferedReader(InputStreamReader(p.inputStream), 1024).use {
            it.readLine()
        }
    } catch (_: IOException) {
        null
    }
}
