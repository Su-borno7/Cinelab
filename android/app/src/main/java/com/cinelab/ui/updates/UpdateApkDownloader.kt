package com.cinelab.ui.updates

import android.content.Context
import androidx.core.content.pm.PackageInfoCompat
import com.lagradost.cloudstream3.ui.settings.ApkUpdater
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.URI
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request

internal data class UpdateProgress(val bytes: Long, val total: Long?) {
    val percent: Int? get() = updatePercent(bytes, total)
}

internal fun updatePercent(bytes: Long, total: Long?): Int? =
    total?.takeIf { it > 0 }?.let { ((bytes.coerceAtLeast(0).toDouble() / it) * 100).toInt().coerceIn(0, 100) }

internal fun validUpdatePackage(expectedPackage: String, archivePackage: String?, installedCode: Long,
                                archiveCode: Long, expectedVersion: AppVersion,
                                archiveVersion: String?): Boolean {
    if (archivePackage != expectedPackage || archiveCode <= installedCode) return false
    val parsed = archiveVersion?.let(::parseVersion)
    return parsed == null || parsed >= expectedVersion
}

private const val MAX_APK_BYTES = 500L * 1024 * 1024
private val updateClient = OkHttpClient.Builder()
    .followRedirects(false).followSslRedirects(false)
    .connectTimeout(15, TimeUnit.SECONDS).readTimeout(30, TimeUnit.SECONDS).build()

/** Files in this dedicated directory are ours; never delete other app cache files. */
private fun clearUpdateFiles(directory: File) {
    directory.listFiles()?.filter { it.isFile && it.name.startsWith("cinelab-update") && it.extension == "apk" }
        ?.forEach { it.delete() }
}

/** Reuses the legacy updater's cancellable copy, but fails closed on validation and SHA-256. */
internal suspend fun storeUpdateStream(directory: File, input: InputStream, total: Long?, sha256: String?,
                                       onProgress: (UpdateProgress) -> Unit, validate: (File) -> Boolean): File =
    withContext(Dispatchers.IO) {
        check(directory.isDirectory || directory.mkdirs()) { "Cannot create update directory" }
        clearUpdateFiles(directory)
        require(total == null || total in 1..MAX_APK_BYTES) { "Invalid download size" }
        val temp = File.createTempFile("cinelab-update-", ".apk", directory)
        var completed = false
        try {
            var written = 0L
            onProgress(UpdateProgress(0, total))
            temp.outputStream().use { output ->
                ApkUpdater.transfer(output, input, total, downloadProgress = { bytes, _ ->
                    if (bytes > MAX_APK_BYTES) throw IOException("Update is too large")
                    written = bytes
                    onProgress(UpdateProgress(bytes, total))
                }, digest = null)
            }
            currentCoroutineContext().ensureActive()
            check(written > 0 && temp.length() == written && (total == null || written == total)) { "Incomplete update" }
            if (sha256 != null) {
                require(sha256.matches(Regex("[a-fA-F0-9]{64}"))) { "Invalid update digest" }
                val md = MessageDigest.getInstance("SHA-256")
                temp.inputStream().use { source ->
                    val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
                    while (true) {
                        currentCoroutineContext().ensureActive()
                        val count = source.read(buffer)
                        if (count < 0) break
                        md.update(buffer, 0, count)
                    }
                }
                val actual = md.digest().joinToString("") { "%02x".format(it.toInt() and 0xff) }
                check(actual.equals(sha256, ignoreCase = true)) { "Update digest mismatch" }
            }
            check(validate(temp)) { "APK package or version does not match" }
            currentCoroutineContext().ensureActive()
            val result = File(directory, "cinelab-update.apk")
            check(temp.renameTo(result)) { "Could not save update" }
            completed = true
            result
        } finally {
            if (!completed) clearUpdateFiles(directory)
        }
    }

internal class UpdateApkDownloader(private val context: Context) {
    companion object { private val mutex = Mutex() }

    suspend fun download(release: UpdateRelease, onProgress: (UpdateProgress) -> Unit): File = mutex.withLock {
        val initial = release.apkUrl
        val directory = File(context.cacheDir, "updates")
        try {
        withContext(Dispatchers.IO) {
            clearUpdateFiles(directory)
            require(validInitialApkUrl(initial)) { "No trusted APK asset is available" }
            coroutineScope {
                val active = AtomicReference<Call?>(null)
                // This child is cancelled promptly even while execute/read blocks on IO.
                val canceller = launch(start = CoroutineStart.UNDISPATCHED) {
                    try { awaitCancellation() } finally { active.getAndSet(null)?.cancel() }
                }
                try {
                    var url = initial!!
                    var redirects = 0
                    while (true) {
                        currentCoroutineContext().ensureActive()
                        check(trustedUpdateUrl(url)) { "Untrusted update host" }
                        val call = updateClient.newCall(Request.Builder().url(url)
                            .header("User-Agent", "Cinelab-Android").build())
                        active.set(call)
                        currentCoroutineContext().ensureActive()
                        val response = call.execute()
                        response.use { result ->
                            if (result.code in listOf(301, 302, 303, 307, 308)) {
                                check(redirects++ < 5) { "Too many redirects" }
                                val location = result.header("Location") ?: error("Missing redirect")
                                val destination = URI(url).resolve(location).toString()
                                check(trustedUpdateUrl(destination)) { "Untrusted update redirect" }
                                url = destination
                            } else {
                                check(result.isSuccessful) { "Update download failed" }
                                val body = result.body ?: error("Empty update response")
                                val length = body.contentLength().takeIf { it >= 0 }
                                val pm = context.packageManager
                                val installed = PackageInfoCompat.getLongVersionCode(pm.getPackageInfo(context.packageName, 0))
                                return@coroutineScope body.byteStream().use { input ->
                                    storeUpdateStream(directory, input, length, release.sha256, onProgress) { file ->
                                        val archive = pm.getPackageArchiveInfo(file.absolutePath, 0)
                                        archive != null && validUpdatePackage(context.packageName, archive.packageName, installed,
                                            PackageInfoCompat.getLongVersionCode(archive), release.version, archive.versionName)
                                    }
                                }
                            }
                        }
                    }
                    @Suppress("UNREACHABLE_CODE") error("Unreachable")
                } finally {
                    active.set(null)
                    canceller.cancel()
                }
            }
        }
        } catch (failure: Throwable) {
            withContext(NonCancellable + Dispatchers.IO) { clearUpdateFiles(directory) }
            throw failure
        }
    }
}
