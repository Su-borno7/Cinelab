package com.cinelab.bridge

import com.fasterxml.jackson.databind.ObjectMapper
import com.fasterxml.jackson.databind.SerializationFeature
import com.lagradost.cloudstream3.AnimeLoadResponse
import com.lagradost.cloudstream3.CloudStreamApp
import com.lagradost.cloudstream3.MainAPI
import com.lagradost.cloudstream3.MainPageRequest
import com.lagradost.cloudstream3.SearchResponseList
import com.lagradost.cloudstream3.SubtitleFile
import com.lagradost.cloudstream3.utils.ExtractorLink
import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File
import java.net.InetSocketAddress
import java.nio.charset.StandardCharsets
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import java.util.concurrent.locks.Lock
import java.util.concurrent.locks.ReentrantReadWriteLock

/**
 * Cinelab bridge — loads CloudStream `.cs3` extensions and serves the parts
 * of their API that the desktop app needs over loopback HTTP/JSON.
 *
 * Usage: java com.cinelab.bridge.Main [userDataDir]
 * Prints `CINELAB_PORT=<port>` on stdout when ready.
 */
object Main {
    /** After the first link is found, how long to keep collecting more before answering. */
    private const val LINKS_GRACE_MS = 2_500L

    private val mapper = ObjectMapper().apply {
        disable(SerializationFeature.FAIL_ON_EMPTY_BEANS)
    }

    @JvmStatic
    fun main(args: Array<String>) {
        val userDataDir = File(
            args.getOrNull(0)
                ?: System.getProperty("cinelab.userdata")
                ?: File(System.getProperty("user.home"), ".cinelab-bridge").absolutePath
        )
        userDataDir.mkdirs()
        val cacheDir = File(System.getProperty("cinelab.cache.dir") ?: File(userDataDir, "cache").absolutePath)
        cacheDir.mkdirs()

        // Headless host context for the extension API (prefs store, cache dirs, ...)
        CloudStreamApp.init(CloudStreamApp(), userDataDir)

        val host = PluginHost(cacheDir)
        // Requests (home/search/load/loadlinks) share the READ lock and run in parallel; only
        // reload() takes the WRITE lock. A single exclusive lock used to serialise every provider
        // call, so with a full provider set most requests timed out while waiting in line.
        val pluginLock = ReentrantReadWriteLock(true)
        // Per-session secret handed over by the desktop app. Missing/empty = fail CLOSED — every request is refused.
        val sessionToken = System.getenv("CINELAB_BRIDGE_TOKEN").orEmpty()
        if (sessionToken.isEmpty()) {
            // Loud, not silent: the bridge is reachable but locks every request out.
            System.err.println("I/Cinelab: WARNING — CINELAB_BRIDGE_TOKEN is not set; the bridge will refuse ALL requests.")
        }
        // Plugin files may only be loaded from this directory (empty = unchecked, dev runs).
        val pluginsDir = System.getenv("CINELAB_PLUGINS_DIR")?.takeIf { it.isNotBlank() }?.let { File(it).canonicalFile }
        val startNanos = System.nanoTime()

        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.executor = Executors.newCachedThreadPool { r -> Thread(r, "cinelab-http").apply { isDaemon = true } }

        fun json(exchange: HttpExchange, status: Int, body: Any?) {
            val bytes = mapper.writeValueAsBytes(body)
            exchange.responseHeaders.set("Content-Type", "application/json; charset=utf-8")
            exchange.responseHeaders.set("Cache-Control", "no-store")
            exchange.sendResponseHeaders(status, bytes.size.toLong())
            exchange.responseBody.use { it.write(bytes) }
        }

        fun error(exchange: HttpExchange, status: Int, message: String) =
            json(exchange, status, mapOf("error" to message))

        fun readBody(exchange: HttpExchange): Map<*, *> {
            val text = exchange.requestBody.readBytes().toString(StandardCharsets.UTF_8).trim()
            if (text.isEmpty()) return emptyMap<Any?, Any?>()
            return mapper.readValue(text, Map::class.java) ?: emptyMap<Any?, Any?>()
        }

        fun providerFrom(body: Map<*, *>): MainAPI {
            val name = body["provider"] as? String
                ?: throw IllegalArgumentException("missing 'provider'")
            return host.findProvider(name)
                ?: throw IllegalArgumentException("No provider '$name' is loaded — reload plugins first")
        }

        fun providersJson(): List<Map<String, Any?>> =
            host.loaded.flatMap { loadedPlugin ->
                // A plugin can register several providers (DhakaFlix 7/9/12/14, 9kMovies Info/Org…).
                // The plugin name alone cannot address one of them, so those get "<plugin>::<name>".
                val multi = loadedPlugin.providers.size > 1
                loadedPlugin.providers.map {
                    val id = if (multi) "${loadedPlugin.internalName}::${it.name}" else loadedPlugin.internalName
                    Serialize.provider(loadedPlugin.internalName, id, it)
                }
            }

        fun handle(exchange: HttpExchange) {
            val path = exchange.requestURI?.rawPath ?: "/"
            val method = exchange.requestMethod ?: "GET"
            try {
                // Only the desktop app (which knows the token) may talk to the bridge.
                // Without this, any web page could POST to 127.0.0.1:<port>/reload and make
                // the JVM load arbitrary plugin files. Missing/empty token fails closed.
                if (!BridgeAuth.isAuthorized(
                        exchange.requestHeaders.getFirst("Origin"),
                        exchange.requestHeaders.getFirst("X-Cinelab-Token"),
                        sessionToken
                    )
                ) {
                    error(exchange, 403, "forbidden")
                    return
                }
                when {
                    method == "GET" && path == "/health" ->
                        json(exchange, 200, mapOf(
                            "ok" to true,
                            "uptimeMs" to TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startNanos),
                            "providers" to host.allProviders.size,
                            "loaded" to host.loaded.map { it.internalName },
                        ))

                    method == "GET" && path == "/providers" ->
                        json(exchange, 200, mapOf("providers" to providersJson()))

                    method == "POST" && path == "/reload" -> {
                        val body = readBody(exchange)
                        @Suppress("UNCHECKED_CAST")
                        val plugins = (body["plugins"] as? List<Map<String, Any?>>) ?: emptyList()
                        val refs = plugins.map { p ->
                            val internalName = (p["internalName"] as? String)?.takeIf { it.isNotBlank() }
                                ?: throw IllegalArgumentException("plugin entry missing internalName")
                            val filePath = (p["filePath"] as? String)
                                ?: throw IllegalArgumentException("plugin entry missing filePath")
                            if (pluginsDir != null) {
                                val canonical = File(filePath).canonicalFile
                                val root = pluginsDir.path
                                if (canonical.path != root && !canonical.path.startsWith(root + File.separator)) {
                                    throw IllegalArgumentException("refusing to load a plugin outside the plugins directory")
                                }
                            }
                            PluginHost.PluginRef(internalName, filePath)
                        }
                        // Translation happens BEFORE the write lock so provider traffic is
                        // not stalled behind minutes of dex→jar work (cold Phisher batches).
                        host.prewarm(refs)
                        val (loaded, failed) = pluginLock.writeLock().withLockCompat {
                            host.reload(refs)
                        }
                        json(exchange, 200, mapOf(
                            "loaded" to loaded.map { it.internalName },
                            "failed" to failed.map { mapOf("internalName" to it.internalName, "error" to it.error) },
                            "providers" to providersJson(),
                        ))
                    }

                    method == "POST" && path == "/home" -> {
                        val body = readBody(exchange)
                        // Lookup and plugin call happen inside the same read lock so a concurrent
                        // reload() cannot swap the provider out from under us.
                        val homeResponse = pluginLock.readLock().withLockCompat {
                            val provider = providerFrom(body)
                            val page = (body["page"] as? Number)?.toInt() ?: 1
                            // The desktop Home aggregates every provider, so a provider only needs to show its
                            // first few sections; loading all of them one after another was the slowest part
                            // of opening Home. Sections load at most 3 at a time.
                            val maxSections = (body["maxSections"] as? Number)?.toInt()?.coerceIn(1, 50) ?: 4
                            val sectionSlots = Semaphore(3)
                            val lists = runBlocking {
                              coroutineScope {
                                provider.mainPage.take(maxSections).map { section -> async(Dispatchers.IO) { sectionSlots.withPermit {
                                val request = MainPageRequest(section.name, section.data, section.horizontalImages)
                                runCatching {
                                    val response = withTimeout(30_000) { provider.getMainPage(page, request) }
                                    if (response == null) {
                                        mapOf("name" to section.name, "horizontalImages" to section.horizontalImages, "error" to "plugin returned null")
                                    } else mapOf(
                                        "name" to section.name,
                                        "horizontalImages" to section.horizontalImages,
                                        "hasNext" to response.hasNext,
                                        "rows" to response.items.map { row ->
                                            mapOf(
                                                "name" to row.name,
                                                "isHorizontalImages" to row.isHorizontalImages,
                                                "items" to row.list.map(Serialize::searchResponse),
                                            )
                                        },
                                    )
                                }.getOrElse { t ->
                                    mapOf("name" to section.name, "horizontalImages" to section.horizontalImages, "error" to (t.message ?: t.javaClass.name))
                                }
                                } } }.awaitAll()
                              }
                            }
                            mapOf("provider" to provider.name, "page" to page, "lists" to lists)
                        }
                        json(exchange, 200, homeResponse)
                    }

                    method == "POST" && path == "/search" -> {
                        val body = readBody(exchange)
                        val searchResponseBody = pluginLock.readLock().withLockCompat {
                            val provider = providerFrom(body)
                            val query = (body["query"] as? String)?.trim()
                                ?: throw IllegalArgumentException("missing 'query'")
                            val page = (body["page"] as? Number)?.toInt() ?: 1
                            val result = runBlocking {
                                withTimeout(30_000) { provider.search(query, page) }
                            }
                            val items: List<*> = when (result) {
                                null -> emptyList<Any>()
                                is SearchResponseList -> result.items
                                else -> emptyList<Any>()
                            }
                            @Suppress("UNCHECKED_CAST")
                            val serialized = (items as List<com.lagradost.cloudstream3.SearchResponse>)
                                .map(Serialize::searchResponse)
                            mapOf(
                                "provider" to provider.name,
                                "query" to query,
                                "page" to page,
                                "hasNext" to ((result as? SearchResponseList)?.hasNext ?: false),
                                "items" to serialized,
                            )
                        }
                        json(exchange, 200, searchResponseBody)
                    }

                    method == "POST" && path == "/load" -> {
                        val body = readBody(exchange)
                        val loadBody = pluginLock.readLock().withLockCompat {
                            val provider = providerFrom(body)
                            val url = (body["url"] as? String)
                                ?: throw IllegalArgumentException("missing 'url'")
                            val response = runBlocking {
                                withTimeout(45_000) { provider.load(url) }
                            } ?: throw IllegalStateException("plugin returned null for load($url)")
                            Serialize.loadResponse(response)
                        }
                        json(exchange, 200, loadBody)
                    }

                    method == "POST" && path == "/loadlinks" -> {
                        val body = readBody(exchange)
                        val loadLinksBody = pluginLock.readLock().withLockCompat {
                            val provider = providerFrom(body)
                            val data = (body["data"] as? String)
                                ?: throw IllegalArgumentException("missing 'data'")
                            val links = ConcurrentLinkedQueue<ExtractorLink>()
                            val subtitles = ConcurrentLinkedQueue<SubtitleFile>()
                            // loadLinks() only returns after EVERY extractor of the provider has finished,
                            // which can take minutes when one host is dead. The player needs the first
                            // working link, so answer shortly after the first link shows up (the rest can
                            // still arrive during a short grace period) instead of waiting for the slowest.
                            runBlocking {
                                val job = async(Dispatchers.IO, start = CoroutineStart.DEFAULT) {
                                    provider.loadLinks(
                                        data = data,
                                        isCasting = false,
                                        subtitleCallback = { subtitles.add(it) },
                                        callback = { links.add(it) },
                                    )
                                }
                                val finished = withTimeoutOrNull(120_000) {
                                    var firstLinkAt = 0L
                                    while (job.isActive) {
                                        if (links.isNotEmpty()) {
                                            if (firstLinkAt == 0L) firstLinkAt = System.nanoTime()
                                            if ((System.nanoTime() - firstLinkAt) / 1_000_000 >= LINKS_GRACE_MS) break
                                        }
                                        delay(50)
                                    }
                                    true
                                }
                                if (job.isActive) {
                                    job.cancelAndJoin() // enough links, or timed out: stop the slow extractors
                                } else {
                                    // the provider finished (or failed) on its own: keep reporting its error if nothing was found
                                    val outcome = runCatching { job.await() }
                                    if (links.isEmpty()) outcome.getOrThrow()
                                }
                                if (finished == null && links.isEmpty()) throw IllegalStateException("Timed out while resolving links")
                            }
                            mapOf(
                                "provider" to provider.name,
                                "links" to links.map(Serialize::extractorLink),
                                "subtitles" to subtitles.map(Serialize::subtitleFile),
                            )
                        }
                        json(exchange, 200, loadLinksBody)
                    }

                    method == "POST" && path == "/shutdown" -> {
                        json(exchange, 200, mapOf("ok" to true))
                        Thread { runCatching { server.stop(0) } }.start()
                    }

                    else -> error(exchange, 404, "unknown endpoint: $method $path")
                }
            } catch (t: Throwable) {
                val message = t.message ?: t.javaClass.name
                t.printStackTrace()
                runCatching { error(exchange, 500, message) }
            } finally {
                runCatching { exchange.close() }
            }
        }

        server.createContext("/") { exchange -> handle(exchange) }
        server.start()
        val port = server.address.port
        println("CINELAB_PORT=$port")
        System.out.flush()
        println("I/Cinelab: bridge ready (userDataDir=${userDataDir.absolutePath})")
        System.out.flush()
    }
    /** Java [Lock] has no Kotlin stdlib `withLock` extension; this is the bridge-local one. */
    private inline fun <T> Lock.withLockCompat(block: () -> T): T {
        lock()
        return try {
            block()
        } finally {
            unlock()
        }
    }
}
