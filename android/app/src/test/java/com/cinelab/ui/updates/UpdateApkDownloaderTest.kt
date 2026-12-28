package com.cinelab.ui.updates

import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream
import java.security.MessageDigest
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.launch
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.job
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class UpdateApkDownloaderTest {
    @get:Rule val temp = TemporaryFolder()

    @Test fun `only exact trusted HTTPS hosts and APK asset paths are allowed`() {
        listOf("https://github.com/o/r/releases/download/v/app.apk", "https://release-assets.githubusercontent.com/a?token=x",
            "https://objects.githubusercontent.com/a").forEach { assertTrue(trustedUpdateUrl(it)) }
        listOf("http://github.com/o/a.apk", "https://github.com.evil.test/a.apk", "https://github.com@evil.test/a.apk",
            "https://evil.test/a.apk", "https://github.com:444/a.apk", "file:///a.apk", "not a url")
            .forEach { assertFalse(trustedUpdateUrl(it)) }
        assertTrue(validInitialApkUrl("https://github.com/o/a.APK?token=x"))
        assertTrue(validInitialApkUrl("https://release-assets.githubusercontent.com/opaque?token=x"))
        assertFalse(validInitialApkUrl("https://github.com/o/a.zip?file=a.apk"))
        assertFalse(validInitialApkUrl("https://github.com/o/releases"))
        assertFalse(trustedUpdateUrl(java.net.URI("https://github.com/o/a.apk").resolve("https://evil.test/a.apk").toString()))
    }

    @Test fun `progress handles unknown sizes and clamps safely`() {
        assertNull(updatePercent(0, null)); assertNull(updatePercent(100, 0))
        assertEquals(25, updatePercent(25, 100)); assertEquals(100, updatePercent(200, 100))
        assertEquals(0, updatePercent(-1, 100)); assertEquals(100, updatePercent(Long.MAX_VALUE, 1))
    }

    @Test fun `package identity and installed version are required`() {
        val expected = AppVersion(1, 0, 64)
        assertTrue(validUpdatePackage("com.test", "com.test", 63, 64, expected, "1.0.64"))
        assertTrue(validUpdatePackage("com.test", "com.test", 63, 64, expected, null))
        assertFalse(validUpdatePackage("com.test", "com.other", 63, 64, expected, "1.0.64"))
        assertFalse(validUpdatePackage("com.test", "com.test", 64, 64, expected, "1.0.64"))
        assertFalse(validUpdatePackage("com.test", "com.test", 63, 64, expected, "1.0.63"))
    }

    @Test fun `successful copy validates digest and removes stale files`() = runBlocking {
        val dir = temp.newFolder("updates")
        dir.resolve("cinelab-update-old.apk").writeText("old")
        val data = "test bytes".toByteArray()
        val digest = MessageDigest.getInstance("SHA-256").digest(data).joinToString("") { "%02x".format(it.toInt() and 255) }
        val progress = mutableListOf<UpdateProgress>()
        val result = storeUpdateStream(dir, ByteArrayInputStream(data), data.size.toLong(), digest, { progress.add(it) }) { true }
        assertArrayEquals(data, result.readBytes())
        assertEquals(listOf("cinelab-update.apk"), dir.list()!!.toList())
        assertEquals(100, progress.last().percent)
    }

    @Test fun `failed cancelled and invalid downloads remove partial APKs`() = runBlocking {
        val dir = temp.newFolder("failures")
        val broken = object : InputStream() {
            var calls = 0
            override fun read(): Int = if (calls++ == 0) 7 else throw IOException("broken")
        }
        try { storeUpdateStream(dir, broken, null, null, {}, { true }); fail("expected failure") } catch (_: IOException) { }
        assertTrue(dir.list()!!.isEmpty())
        val cancelled = object : InputStream() { override fun read(): Int = throw CancellationException("cancel") }
        try { storeUpdateStream(dir, cancelled, null, null, {}, { true }); fail("expected cancellation") } catch (_: CancellationException) { }
        assertTrue(dir.list()!!.isEmpty())
        try { storeUpdateStream(dir, ByteArrayInputStream(byteArrayOf(1)), 1, "0".repeat(64), {}, { true }); fail("expected digest mismatch") } catch (_: IllegalStateException) { }
        assertTrue(dir.list()!!.isEmpty())
        try { storeUpdateStream(dir, ByteArrayInputStream(byteArrayOf(1)), 1, null, {}, { false }); fail("expected validation failure") } catch (_: IllegalStateException) { }
        assertTrue(dir.list()!!.isEmpty())
        try { storeUpdateStream(dir, ByteArrayInputStream(byteArrayOf(1)), 2, null, {}, { true }); fail("expected short read") } catch (_: IllegalStateException) { }
        assertTrue(dir.list()!!.isEmpty())
    }

    @Test fun `cancelling a running copy removes the partial file`() = runBlocking {
        val dir = temp.newFolder("cancelled")
        val work = launch {
            val owner = currentCoroutineContext().job
            storeUpdateStream(dir, ByteArrayInputStream(ByteArray(100_000)), null, null,
                { if (it.bytes > 0) owner.cancel() }, { true })
        }
        work.join()
        assertTrue(work.isCancelled)
        assertTrue(dir.list()!!.isEmpty())
    }

    @Test fun `asset digest must be valid and release note checksums identify the file`() {
        val hash = "a".repeat(64)
        assertEquals(hash, updateAssetDigest("sha256:$hash", "", "app.apk"))
        assertEquals(hash, updateAssetDigest(null, "$hash  app.apk", "app.apk"))
        assertNull(updateAssetDigest(null, "$hash  other.apk", "app.apk"))
        assertEquals(hash, updateAssetDigest(null, "SHA-256: $hash", "app.apk", allowGeneric = true))
        assertNull(updateAssetDigest(null, "SHA-256: $hash", "app.apk", allowGeneric = false))
        try { updateAssetDigest("sha256:bad", "", "app.apk"); fail("expected invalid digest") } catch (_: IllegalArgumentException) { }
    }
}
