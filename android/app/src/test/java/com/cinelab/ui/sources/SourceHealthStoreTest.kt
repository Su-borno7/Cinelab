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
    @Test fun `group payload round trips source identities without losing url punctuation`() {
        val first = com.cinelab.ui.components.PosterItem("1", "A/B", null, typeLabel = "Movie",
            providerName = "Provider / A", providerUrl = "https://example.test/a?x=1&y=2", year = "2020")
        val second = first.copy(id = "2", providerName = "Provider B", providerUrl = "opaque/data")
        val group = groupSearchResults(listOf(first, second)).single()
        val payload = parseSourceGroup(group.toPayload())!!
        assertEquals(group.key, payload.key)
        assertEquals(listOf(ProviderSource("Provider / A", "https://example.test/a?x=1&y=2"),
            ProviderSource("Provider B", "opaque/data")), payload.sources)
        assertEquals(null, parseSourceGroup("not json"))
    }

    @Test fun `group payload retains more than thirty matching providers`() {
        val results = (1..35).map { index ->
            com.cinelab.ui.components.PosterItem("$index", "Title", null, typeLabel = "Movie",
                providerName = "Provider $index", providerUrl = "https://example.test/$index")
        }
        val group = groupSearchResults(results).single()
        assertEquals(35, group.sourceCount)
        assertEquals(35, parseSourceGroup(group.toPayload())!!.sources.size)
    }

    @Test fun `ranking reads each provider health once per update`() {
        val reads = mutableMapOf<String, Int>()
        rankSources(listOf("A", "B", "A", "C"), { it }, { name ->
            reads[name] = (reads[name] ?: 0) + 1
            SourceHealth()
        }, null)
        assertEquals(mapOf("A" to 1, "B" to 1, "C" to 1), reads)
    }

}
