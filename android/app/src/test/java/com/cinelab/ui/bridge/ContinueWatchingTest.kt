package com.cinelab.ui.bridge

import android.content.Context
import com.lagradost.api.getContext
import com.lagradost.api.setContext
import com.lagradost.cloudstream3.CloudStreamApp
import com.lagradost.cloudstream3.StubApplication
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.ui.result.getLoadResponseIdFromUrl
import com.lagradost.cloudstream3.utils.DataStore
import com.lagradost.cloudstream3.utils.DataStoreHelper
import com.lagradost.cloudstream3.utils.DOWNLOAD_HEADER_CACHE
import com.lagradost.cloudstream3.utils.DOWNLOAD_HEADER_CACHE_BACKUP
import com.lagradost.cloudstream3.utils.PREFERENCES_NAME
import com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadHeaderCached
import com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager.DownloadType
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.lang.ref.WeakReference

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = StubApplication::class)
class ContinueWatchingTest {
    private val context: Context get() = RuntimeEnvironment.getApplication()
    private val contextField = CloudStreamApp::class.java.getDeclaredField("_context").apply { isAccessible = true }
    private var oldContext: Any? = null
    private var oldApiContext: Any? = null

    @Before fun setUp() {
        oldContext = contextField.get(null)
        oldApiContext = getContext()
        contextField.set(null, WeakReference(context))
        setContext(context)
        context.getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE).edit().clear().commit()
        context.getSharedPreferences("cinelab_collections", Context.MODE_PRIVATE).edit().clear().commit()
    }

    @After fun tearDown() {
        context.getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE).edit().clear().commit()
        context.getSharedPreferences("cinelab_collections", Context.MODE_PRIVATE).edit().clear().commit()
        contextField.set(null, oldContext)
        setContext(oldApiContext)
    }

    @Test fun `saving resume does not create a download or overwrite its poster`() = runTest {
        val url = "https://example.test/movie"
        val provider = "Test"
        val id = getLoadResponseIdFromUrl(url, provider)
        val header = DownloadHeaderCached(provider, url, TvType.Movie, "Existing", "poster", 1L, id)
        CloudStreamApp.setKey(DOWNLOAD_HEADER_CACHE, id.toString(), header)
        CinelabBridge.saveWatchProgress(url, provider, "Movie", null, "Movie", 12000, 60000)
        assertEquals(Pair(12000L, 60000L), CinelabBridge.getWatchProgress(url, provider))
        val downloads = CinelabBridge.loadDownloads(context)
        assertEquals(1, downloads.size)
        assertEquals("poster", downloads.single().posterUrl)
        CinelabBridge.saveWatchProgress("https://example.test/other", provider, "Other", null, "Movie", 13000, 60000)
        assertEquals(1, CinelabBridge.loadDownloads(context).size)
    }

    @Test fun `download records look up status by episode not parent`() {
        val parentId = 31415
        val firstId = 31416
        val secondId = 31417
        val header = DownloadHeaderCached("Test", "https://example.test/show", TvType.TvSeries, "Show", null, 1L, parentId)
        CloudStreamApp.setKey(DOWNLOAD_HEADER_CACHE, parentId.toString(), header)
        fun episode(id: Int, number: Int) = com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadEpisodeCached(
            name = "Episode $number", poster = null, episode = number, season = 1,
            parentId = parentId, description = null, cacheTime = 1L, id = id,
        )
        val folder = DataStore.getFolderName(com.lagradost.cloudstream3.utils.DOWNLOAD_EPISODE_CACHE, parentId.toString())
        CloudStreamApp.setKey(folder, firstId.toString(), episode(firstId, 1))
        CloudStreamApp.setKey(folder, secondId.toString(), episode(secondId, 2))
        val statuses = com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager.downloadStatus
        statuses[parentId] = DownloadType.IsDone
        statuses[firstId] = DownloadType.IsDownloading
        statuses[secondId] = DownloadType.IsFailed
        try {
            val items = CinelabBridge.loadDownloads(context).associateBy { it.id }
            assertEquals(setOf(firstId.toString(), secondId.toString()), items.keys)
            assertEquals("Downloading", items[firstId.toString()]?.statusText)
            assertEquals("Failed", items[secondId.toString()]?.statusText)
        } finally {
            statuses.remove(parentId)
            statuses.remove(firstId)
            statuses.remove(secondId)
        }
    }

    @Test fun `legacy backup resume metadata remains visible without touching downloads`() = runTest {
        val id = 947281
        val header = DownloadHeaderCached("Test", "https://example.test/legacy", TvType.Movie, "Legacy", "poster", 1L, id)
        CloudStreamApp.setKey(DOWNLOAD_HEADER_CACHE_BACKUP, id.toString(), header)
        DataStoreHelper.setLastWatched(id, id, null, null)
        DataStoreHelper.setViewPos(id, 15000, 60000)
        val items = CinelabBridge.loadContinueWatching(context)
        assertEquals("Legacy", items.single().title)
        assertEquals("poster", items.single().posterUrl)
        assertTrue(CinelabBridge.loadDownloads(context).isEmpty())
        val saved = with(DataStore) { context.getKey<DownloadHeaderCached>(DOWNLOAD_HEADER_CACHE_BACKUP, id.toString()) }
        assertEquals(header, saved)
    }
    @Test fun `deleting a collection preserves bookmarks`() = runTest {
        val store = com.cinelab.ui.collections.CollectionStore(context)
        val url = "https://example.test/bookmarked"
        val provider = "Test"
        val result = CinelabBridge.addToLibrary(url, provider, "Bookmarked", null, "Movie")
        assertTrue(result is CinelabBridge.LibraryResult.Added)
        val list = store.create("Collection ${System.nanoTime()}")
        store.setMembership(list.id, com.cinelab.ui.collections.CollectionTitle(provider, url), true)
        store.delete(list.id)
        assertTrue(CinelabBridge.isInLibrary(url, provider))
        assertEquals(listOf(url), CinelabBridge.loadLibrary(context).mapNotNull { it.providerUrl })
    }

    @Test fun `removing bookmark clears memberships without deleting lists`() = runTest {
        val store = com.cinelab.ui.collections.CollectionStore(context)
        val list = store.create("List")
        val title = com.cinelab.ui.collections.CollectionTitle("Provider", "episode")
        CinelabBridge.addToLibrary(title.url, title.provider, "Title", null, "Movie")
        store.setMembership(list.id, title, true)
        assertTrue(CinelabBridge.removeFromLibrary(title.url, title.provider) is CinelabBridge.LibraryResult.Removed)
        assertEquals(listOf(list), store.all())
        assertTrue(!CinelabBridge.isInLibrary(title.url, title.provider))
    }

    @Test fun `resume writes and library clear preserve existing download file metadata`() = runTest {
        val url = "https://example.test/movie"
        val provider = "Test"
        val id = getLoadResponseIdFromUrl(url, provider)
        val info = com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadedFileInfo(
            totalBytes = 120000L, relativePath = "Movies", displayName = "movie.mp4", basePath = "app-private"
        )
        CloudStreamApp.setKey(com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager.KEY_DOWNLOAD_INFO, id.toString(), info)
        CinelabBridge.saveWatchProgress(url, provider, "Movie", null, "Movie", 24000L, 60000L)
        val afterSave = with(DataStore) {
            context.getKey<com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadedFileInfo>(
                com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager.KEY_DOWNLOAD_INFO, id.toString())
        }
        assertEquals(info, afterSave)
        assertTrue(CinelabBridge.clearLibrary())
        val afterClear = with(DataStore) {
            context.getKey<com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadedFileInfo>(
                com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager.KEY_DOWNLOAD_INFO, id.toString())
        }
        assertEquals(info, afterClear)
    }

    @Test fun `clearing library removes resume without deleting download records`() = runTest {
        val url = "https://example.test/movie"
        val id = getLoadResponseIdFromUrl(url, "Test")
        val header = DownloadHeaderCached("Test", url, TvType.Movie, "Movie", "poster", 1L, id)
        CloudStreamApp.setKey(DOWNLOAD_HEADER_CACHE, id.toString(), header)
        CinelabBridge.saveWatchProgress(url, "Test", "Movie", null, "Movie", 12000, 60000)
        assertTrue(CinelabBridge.clearLibrary())
        assertTrue(CinelabBridge.loadContinueWatching(context).isEmpty())
        assertEquals(1, CinelabBridge.loadDownloads(context).size)
    }

    @Test fun `deleting a downloaded file preserves watching bookmarks and collections`() = runTest {
        val provider = "Test"
        val url = "https://example.test/deletion-isolation"
        val id = getLoadResponseIdFromUrl(url, provider)
        val base = java.io.File(context.cacheDir, "deletion-${System.nanoTime()}")
        val folder = java.io.File(base, "Movies").apply { mkdirs() }
        val file = java.io.File(folder, "movie.mp4").apply { writeBytes(ByteArray(16) { 7 }) }
        val manager = com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager
        val info = com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadedFileInfo(
            totalBytes = file.length(), relativePath = "Movies", displayName = file.name, basePath = base.absolutePath,
        )
        CloudStreamApp.setKey(manager.KEY_DOWNLOAD_INFO, id.toString(), info)
        CinelabBridge.saveWatchProgress(url, provider, "Movie", null, "Movie", 12000L, 60000L)
        assertTrue(CinelabBridge.addToLibrary(url, provider, "Movie", null, "Movie") is CinelabBridge.LibraryResult.Added)
        val store = com.cinelab.ui.collections.CollectionStore(context)
        val list = store.create("Kept list")
        val title = com.cinelab.ui.collections.CollectionTitle(provider, url)
        store.setMembership(list.id, title, true)
        val scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.IO)
        val done = java.util.concurrent.CountDownLatch(1)
        var deleted: Set<Int> = emptySet()
        try {
            assertTrue(manager.getDownloadFileInfo(context, id) != null)
            manager.deleteFilesAndUpdateSettings(context, setOf(id), scope) { result -> deleted = result; done.countDown() }
            assertTrue("deletion callback timed out", done.await(20, java.util.concurrent.TimeUnit.SECONDS))
            assertEquals(setOf(id), deleted)
            assertTrue(!file.exists())
            assertEquals(Pair(12000L, 60000L), CinelabBridge.getWatchProgress(url, provider))
            assertEquals(listOf("Movie"), CinelabBridge.loadContinueWatching(context).map { it.title })
            assertTrue(CinelabBridge.isInLibrary(url, provider))
            assertEquals(listOf(list.copy(titles = setOf(title))), store.all())
        } finally {
            scope.coroutineContext[kotlinx.coroutines.Job]?.cancel()
            base.deleteRecursively()
        }
    }

    @Test fun `coordinated finished deletion preserves watch history bookmark and list`() = runTest {
        val provider = "Test"
        val url = "https://example.test/coordinator-isolation"
        val id = getLoadResponseIdFromUrl(url, provider)
        val base = java.io.File(context.cacheDir, "coordinator-${System.nanoTime()}")
        val folder = java.io.File(base, "Movies").apply { mkdirs() }
        val file = java.io.File(folder, "movie.mp4").apply { writeBytes(ByteArray(16) { 9 }) }
        val manager = com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager
        val info = com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadedFileInfo(
            totalBytes = file.length(), relativePath = "Movies", displayName = file.name, basePath = base.absolutePath,
        )
        val header = DownloadHeaderCached(provider, url, TvType.Movie, "Movie", null, 1L, id)
        val episode = com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadEpisodeCached(
            name = "Movie", poster = null, episode = 0, season = null, parentId = id,
            description = null, cacheTime = 1L, id = id,
        )
        val episodeFolder = DataStore.getFolderName(com.lagradost.cloudstream3.utils.DOWNLOAD_EPISODE_CACHE, id.toString())
        CloudStreamApp.setKey(DOWNLOAD_HEADER_CACHE, id.toString(), header)
        CloudStreamApp.setKey(episodeFolder, id.toString(), episode)
        CloudStreamApp.setKey(manager.KEY_DOWNLOAD_INFO, id.toString(), info)
        CinelabBridge.saveWatchProgress(url, provider, "Movie", null, "Movie", 12000L, 60000L)
        assertTrue(CinelabBridge.addToLibrary(url, provider, "Movie", null, "Movie") is CinelabBridge.LibraryResult.Added)
        val store = com.cinelab.ui.collections.CollectionStore(context)
        val list = store.create("Preserved list")
        val title = com.cinelab.ui.collections.CollectionTitle(provider, url)
        store.setMembership(list.id, title, true)
        val coordinator = com.lagradost.cloudstream3.utils.downloader.DownloadDeletionCoordinator
        try {
            // Clear-finished must not remove unconfirmed or partial files.
            assertEquals(com.lagradost.cloudstream3.utils.downloader.DownloadDeletionCoordinator.Result.BUSY_OR_NOT_FINISHED, coordinator.remove(context, id, finishedOnly = true))
            assertTrue(file.exists())
            val found = manager.getDownloadFileInfo(context, id)
            assertTrue(found != null)
            com.lagradost.cloudstream3.utils.downloader.DownloadCompletion.record(context, id, found)
            assertEquals(com.lagradost.cloudstream3.utils.downloader.DownloadDeletionCoordinator.Result.REMOVED, coordinator.remove(context, id, finishedOnly = true))
            assertTrue(!file.exists())
            assertEquals(Pair(12000L, 60000L), CinelabBridge.getWatchProgress(url, provider))
            assertEquals(listOf("Movie"), CinelabBridge.loadContinueWatching(context).map { it.title })
            assertTrue(CinelabBridge.isInLibrary(url, provider))
            assertEquals(listOf(list.copy(titles = setOf(title))), store.all())
            assertEquals(header, with(DataStore) { context.getKey<DownloadHeaderCached>(DOWNLOAD_HEADER_CACHE, id.toString()) })
            assertTrue(CinelabBridge.loadDownloads(context).isEmpty())
        } finally {
            com.lagradost.cloudstream3.utils.downloader.DownloadRemovalStore.unhide(context, id)
            com.lagradost.cloudstream3.utils.downloader.DownloadCompletion.clear(context, id)
            base.deleteRecursively()
        }
    }

    @Test fun `continue watching preserves route poster and falls back to bookmark`() = runTest {
        val provider = "Test"
        val first = "https://example.test/poster-route"
        val second = "https://example.test/poster-bookmark"
        CinelabBridge.saveWatchProgress(first, provider, "First", "https://example.test/first.jpg", "Movie", 12000, 60000)
        CinelabBridge.saveWatchProgress(first, provider, "First", null, "Movie", 13000, 60000)
        assertTrue(CinelabBridge.addToLibrary(second, provider, "Second", "https://example.test/second.jpg", "Movie") is CinelabBridge.LibraryResult.Added)
        CinelabBridge.saveWatchProgress(second, provider, "Second", null, "Movie", 12000, 60000)
        val posters = CinelabBridge.loadContinueWatching(context).associate { it.title to it.posterUrl }
        assertEquals("https://example.test/first.jpg", posters["First"])
        assertEquals("https://example.test/second.jpg", posters["Second"])
    }

    @Test fun `movie and episode save load and resume metadata round trip without creating downloads`() = runTest {
        val provider = "Provider"
        val movie = "https://example.test/movie-roundtrip"
        val series = "https://example.test/series-roundtrip"
        val first = "episode-data-first"
        val second = "episode-data-second"
        val prefs = androidx.preference.PreferenceManager.getDefaultSharedPreferences(context)
        val hadRemember = prefs.contains("remember_pos")
        val oldRemember = prefs.getBoolean("remember_pos", true)
        prefs.edit().remove("remember_pos").commit()
        assertTrue(CinelabBridge.getPref(context, "remember_pos", true))
        if (hadRemember) prefs.edit().putBoolean("remember_pos", oldRemember).commit()
        CinelabBridge.saveWatchProgress(movie, provider, "Movie", "https://example.test/movie.jpg", "Movie", 12000, 60000)
        CinelabBridge.saveWatchProgress(first, provider, "Series - Pilot", "https://example.test/series.jpg", "Series", 5000, 0,
            parentUrl = series, isEpisode = true)
        CinelabBridge.saveWatchProgress(second, provider, "Series - Two", "https://example.test/series.jpg", "Series", 2000, 10000,
            parentUrl = series, isEpisode = true)
        val entries = CinelabBridge.loadContinueWatching(context).associateBy { it.providerUrl }
        assertEquals(2, entries.size)
        assertEquals("https://example.test/movie.jpg", entries[movie]?.posterUrl)
        assertEquals(0.2f, entries[movie]!!.progressFraction!!, 0.001f)
        assertEquals("https://example.test/series.jpg", entries[second]?.posterUrl)
        assertEquals(series, entries[second]?.resumeParentUrl)
        assertTrue(entries[second]!!.resumeIsEpisode && entries[second]!!.canResumeDirectly)
        assertEquals(0.2f, entries[second]!!.progressFraction!!, 0.001f)
        assertEquals(Pair(5000L, 0L), CinelabBridge.getWatchProgress(first, provider))
        assertEquals(Pair(2000L, 10000L), CinelabBridge.getWatchProgress(second, provider))
        assertTrue(CinelabBridge.loadDownloads(context).isEmpty())
    }

}
