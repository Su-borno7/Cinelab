package com.cinelab.ui.sources

import android.content.Context
import com.lagradost.cloudstream3.StubApplication
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = StubApplication::class)
class SourceHealthStoreTest {
    private val context: Context get() = RuntimeEnvironment.getApplication()
    @After fun clear() { context.getSharedPreferences("cinelab_source_health", Context.MODE_PRIVATE).edit().clear().commit() }

    @Test fun `health and user choice persist and ranking prefers choice then reliable sources`() {
        val store = SourceHealthStore(context)
        store.record("bad", false, 10)
        store.record("good", true, 100)
        store.record("good", true, 200)
        val key = TitleKey("title", "2020", "movie")
        store.remember(key, "bad")
        val fresh = SourceHealthStore(context)
        assertEquals(SourceHealth(2, 0, 125), fresh.health("good"))
        assertEquals("bad", fresh.preferred(key))
        val sources = listOf("bad", "unknown", "good")
        assertEquals(listOf("bad", "good", "unknown"), rankSources(sources, { it }, fresh::health, fresh.preferred(key)))
        assertEquals(listOf("good", "unknown", "bad"), rankSources(sources, { it }, fresh::health, null))
    }
}
