package com.cinelab.ui.player

import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSpec
import com.lagradost.cloudstream3.StubApplication
import org.junit.Assert.assertArrayEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@OptIn(UnstableApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = StubApplication::class)
class PlayerDataSourceTest {
    @Test fun `file uri is read locally when HTTP headers are configured`() {
        val context = RuntimeEnvironment.getApplication()
        val file = java.io.File.createTempFile("player-test", ".mp4", context.cacheDir)
        try {
            val expected = byteArrayOf(1, 2, 3, 4)
            file.writeBytes(expected)
            val source = playerDataSourceFactory(context, mapOf("Authorization" to "test"), "https://example.test/").createDataSource()
            try {
                source.open(DataSpec(Uri.fromFile(file)))
                val actual = ByteArray(expected.size)
                val count = source.read(actual, 0, actual.size)
                org.junit.Assert.assertEquals(expected.size, count)
                assertArrayEquals(expected, actual)
            } finally {
                source.close()
            }
        } finally {
            file.delete()
        }
    }
}
