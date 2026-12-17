package com.cinelab.bridge

import com.fasterxml.jackson.databind.ObjectMapper
import com.lagradost.cloudstream3.APIHolder
import com.lagradost.cloudstream3.MainAPI
import com.lagradost.cloudstream3.plugins.Plugin
import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream
import java.net.URLClassLoader
import java.security.MessageDigest
import java.util.concurrent.CopyOnWriteArrayList
import java.util.zip.ZipInputStream

/**
 * Loads CloudStream `.cs3` extensions (dex bytecode) onto the JVM.
 *
 * The extension API (com.lagradost.cloudstream3.*) is the real upstream library
 * compiled for JVM, the Android framework is replaced by android-shim, and the
 * plugin classes themselves are translated dex → JVM bytecode with dex2jar
 * (cached on disk by file hash).
 */
class PluginHost(private val cacheDir: File) {

    data class PluginRef(val internalName: String, val filePath: String)
    data class Failure(val internalName: String, val error: String)
    data class Loaded(
        val internalName: String,
        val manifestName: String?,
        val manifestVersion: Int?,
        val pluginClassName: String?,
        val requiresResources: Boolean,
        val providers: List<MainAPI>,
        val extractors: List<com.lagradost.cloudstream3.utils.ExtractorApi>,
        val plugin: Plugin,
        val loader: URLClassLoader, // kept so unloadAll() can close it (open jar handles leaked on every reload)
    )

    private val mapper = ObjectMapper()

    /** Currently loaded plugins (reload replaces the whole set). */
    @Volatile
    var loaded: List<Loaded> = emptyList()
        private set

    val allProviders: List<MainAPI>
        get() = loaded.flatMap { it.providers }

    /**
     * Resolve what the app sends: "<plugin>::<provider name>" (plugins with
     * several providers), the plugin name (plugins with a single provider —
     * and, as a last resort, the first provider of a multi-provider plugin),
     * a provider name or its main URL.
     */
    fun findProvider(key: String): MainAPI? {
        val now = loaded
        if (key.contains("::")) {
            val plugin = key.substringBefore("::")
            val name = key.substringAfter("::")
            now.firstOrNull { it.internalName == plugin }
                ?.providers?.firstOrNull { it.name.equals(name, ignoreCase = true) }
                ?.let { return it }
        }
        now.firstOrNull { it.internalName == key && it.providers.size == 1 }?.providers?.firstOrNull()?.let { return it }
        val all = now.flatMap { it.providers }
        return all.firstOrNull { it.name.equals(key, ignoreCase = true) }
            ?: all.firstOrNull { it.mainUrl.trimEnd('/') == key.trimEnd('/') }
            ?: now.firstOrNull { it.internalName == key }?.providers?.firstOrNull()
    }

    /** Translate the dex payload of a .cs3 to a JVM jar, using the on-disk cache. */
    private fun translatedJar(cs3: File): File {
        val sha = sha256Hex(cs3)
        // v2: translated classes are post-processed by NameDesanitizer; jars written before
        // that fix (or before the desktop update that carries it) must not be reused.
        val target = File(cacheDir, "translated/v2-$sha.jar")
        if (target.exists() && target.length() > 0) return target
        target.parentFile.mkdirs()
        // Unique work dir per translation: two threads may translate the same plugin
        // concurrently (prewarm runs outside the write lock) — a shared deleteRecursively
        // tmpDir corrupted both outputs and poisoned the sha-keyed cache.
        val tmpDir = File.createTempFile("classes-$sha", "", File(cacheDir, "classes").apply { mkdirs() })
        tmpDir.delete()
        tmpDir.mkdirs()
        // Canonical root for the zip-slip guard below.
        val tmpRoot = tmpDir.canonicalFile
        var found = 0
        var classEntries = 0
        ZipInputStream(cs3.inputStream().buffered()).use { zip ->
            var entry = zip.nextEntry
            while (entry != null) {
                val name = entry.name
                if (!entry.isDirectory) {
                    when {
                        Regex("classes(\\d*)?\\.dex").matches(File(name).name) -> {
                            val dexBytes = zip.readBytes()
                            val dexFile = File(tmpDir, File(name).name)
                            dexFile.writeBytes(dexBytes)
                            com.googlecode.d2j.dex.Dex2jar.from(dexFile)
                                .withExceptionHandler(com.googlecode.d2j.dex.BaseDexExceptionHandler())
                                .topoLogicalSort()
                                .to(tmpDir.toPath()) // directory: writes <class>.class files
                            found++
                        }
                        // Some community repositories ship plain JVM .class files
                        // instead of dex; copy them through untouched. A hostile archive
                        // could carry entries like ../../evil.class — refuse anything
                        // that would land outside the work dir.
                        name.endsWith(".class") -> {
                            val targetFile = File(tmpDir, name).canonicalFile
                            if (targetFile.path != tmpRoot.path && !targetFile.path.startsWith(tmpRoot.path + File.separator)) {
                                // skip — outside the work directory
                            } else {
                                targetFile.parentFile.mkdirs()
                                targetFile.writeBytes(zip.readBytes())
                                classEntries++
                            }
                        }
                    }
                }
                entry = zip.nextEntry
            }
        }
        if (found == 0 && classEntries == 0) {
            throw IllegalStateException("No classes.dex (or .class files) found in ${cs3.name}")
        }
        if (found > 0) {
            // dex2jar mangles Kotlin value-class member names; restore them or
            // every intrinsic crossing into kotlin-stdlib links to a missing method.
            NameDesanitizer.desanitizeTree(tmpDir)
        }
        // jar the translated .class files
        jarDir(tmpDir, target)
        tmpDir.deleteRecursively()
        return target
    }

    /**
     * Translating a plugin (dex -> jar) is by far the slowest part of the first start and is pure
     * CPU/disk work, so do it for all plugins in parallel. Loading them (which touches global
     * registries such as APIHolder) stays sequential. Errors are ignored here: loadOne() meets
     * them again and reports them per plugin.
     */
    private fun prewarmTranslations(refs: List<PluginRef>) {
        if (refs.size < 2) return
        val pool = java.util.concurrent.Executors.newFixedThreadPool(
            Runtime.getRuntime().availableProcessors().coerceIn(1, 2) // dex2jar is memory hungry (-Xmx768m); one lane is often enough
        )
        try {
            refs.map { ref -> pool.submit(java.util.concurrent.Callable { runCatching { translatedJar(File(ref.filePath)) } }) }
                .forEach { runCatching { it.get() } }
        } finally {
            pool.shutdown()
        }
    }

    private fun jarDir(dir: File, target: File) {
        target.parentFile.mkdirs()
        val tmp = File.createTempFile("plugin", ".jar", target.parentFile)
        java.util.jar.JarOutputStream(tmp.outputStream().buffered()).use { jar ->
            for (file in dir.walkTopDown().filter { it.isFile }) {
                val rel = file.relativeTo(dir).invariantSeparatorsPath
                if (rel.startsWith("classes") && rel.endsWith(".dex")) continue // skip raw dex
                jar.putNextEntry(java.util.jar.JarEntry(rel))
                file.inputStream().use { it.copyTo(jar) }
                jar.closeEntry()
            }
        }
        if (!tmp.renameTo(target)) {
            tmp.copyTo(target, overwrite = true)
            tmp.delete()
        }
    }

    private fun sha256Hex(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        file.inputStream().buffered().use { input ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n <= 0) break
                md.update(buf, 0, n)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    private class ManifestInfo(
        val name: String?,
        val pluginClassName: String?,
        val version: Int?,
        val requiresResources: Boolean,
    )

    private fun readManifest(cs3: File): ManifestInfo {
        ZipInputStream(cs3.inputStream().buffered()).use { zip ->
            var entry = zip.nextEntry
            while (entry != null) {
                if (!entry.isDirectory && entry.name == "manifest.json") {
                    val bytes = zip.readBytes()
                    val node = mapper.readTree(bytes)
                    val requiresResources = node.path("requiresResources").asBoolean(false)
                    return ManifestInfo(
                        name = node.path("name").asText(null),
                        pluginClassName = node.path("pluginClassName").asText(null),
                        version = if (node.path("version").isNumber) node.path("version").asInt() else null,
                        requiresResources = requiresResources,
                    )
                }
                entry = zip.nextEntry
            }
        }
        throw IllegalStateException("manifest.json not found in ${cs3.name}")
    }

    /**
     * Translate every plugin in the set (CPU/disk only — no shared state). Call this BEFORE
     * taking the write lock: translation can take minutes for a cold cache, while provider
     * calls only need the read lock and should not be starved by it. reload() assumes the
     * translations are warm; anything missing is still translated on demand inside loadOne().
     */
    fun prewarm(refs: List<PluginRef>) = prewarmTranslations(refs)

    /** Unload everything, then load the given plugin set. */
    @Synchronized
    fun reload(refs: List<PluginRef>): Pair<List<Loaded>, List<Failure>> {
        unloadAll()
        val newLoaded = mutableListOf<Loaded>()
        val failures = mutableListOf<Failure>()
        for (ref in refs) {
            try {
                newLoaded.add(loadOne(ref))
            } catch (t: Throwable) {
                t.printStackTrace()
                failures.add(Failure(ref.internalName, t.message ?: t.javaClass.name))
            }
        }
        loaded = newLoaded
        return newLoaded to failures
    }

    private fun loadOne(ref: PluginRef): Loaded {
        val cs3 = File(ref.filePath)
        if (!cs3.exists() || !cs3.isFile) throw IllegalStateException("Plugin file not found: ${ref.filePath}")
        val manifest = readManifest(cs3)
        if (manifest.requiresResources) {
            throw IllegalStateException("Plugin requires resources (arsc) — not supported by the desktop bridge")
        }
        val className = manifest.pluginClassName
            ?: throw IllegalStateException("manifest.json has no pluginClassName")

        val before = APIHolder.allProviders.toList()
        val beforeExtractors = com.lagradost.cloudstream3.utils.extractorApis.toList()

        val jar = translatedJar(cs3)
        val parent = Plugin::class.java.classLoader
        val loader = URLClassLoader(arrayOf(jar.toURI().toURL()), parent)

        val clazz = try {
            loader.loadClass(className)
        } catch (e: ClassNotFoundException) {
            throw IllegalStateException("Plugin class $className not found after dex translation", e)
        } catch (e: Throwable) {
            throw IllegalStateException("Failed to load plugin class $className: ${e.message}", e)
        }

        val instance = try {
            clazz.getDeclaredConstructor().newInstance()
        } catch (e: Throwable) {
            throw IllegalStateException("Failed to instantiate $className: ${e.message}", e)
        }
        val plugin = instance as? Plugin
            ?: throw IllegalStateException("$className is not a com.lagradost.cloudstream3.plugins.Plugin")

        plugin.filename = ref.internalName
        val context = com.lagradost.cloudstream3.CloudStreamApp.context
            ?: throw IllegalStateException("Bridge context not initialised")
        try {
            plugin.load(context)
        } catch (e: Throwable) {
            throw IllegalStateException("Plugin load() threw: ${e.message ?: e.javaClass.name}", e)
        }

        val newProviders = APIHolder.allProviders.toList() - before.toSet()
        val newExtractors = com.lagradost.cloudstream3.utils.extractorApis.toList() - beforeExtractors.toSet()
        for (provider in newProviders) provider.sourcePlugin = ref.internalName
        for (extractor in newExtractors) extractor.sourcePlugin = ref.internalName
        println("I/Cinelab: ${ref.internalName} registered ${newProviders.size} provider(s), ${newExtractors.size} extractor(s)")

        return Loaded(
            internalName = ref.internalName,
            manifestName = manifest.name,
            manifestVersion = manifest.version,
            pluginClassName = className,
            requiresResources = manifest.requiresResources,
            providers = newProviders,
            extractors = newExtractors,
            plugin = plugin,
            loader = loader,
        )
    }

    @Synchronized
    fun unloadAll() {
        val current = loaded
        if (current.isNotEmpty()) {
            val toRemove = current.flatMap { it.providers }.toSet()
            APIHolder.allProviders.withLock { APIHolder.allProviders.removeAll(toRemove) }
            // Extractor instances stay in the global registry after a reload — each one pins
            // its plugin classloader, so every reload leaked the whole plugin metaspace.
            val toRemoveExtractors = current.flatMap { it.extractors }.toSet()
            com.lagradost.cloudstream3.utils.extractorApis.withLock {
                com.lagradost.cloudstream3.utils.extractorApis.removeAll(toRemoveExtractors)
            }
            for (loadedPlugin in current) {
                try {
                    loadedPlugin.plugin.beforeUnload()
                } catch (t: Throwable) {
                    System.err.println("W/Cinelab: beforeUnload for ${loadedPlugin.internalName} failed: $t")
                }
                runCatching { loadedPlugin.loader.close() }
            }
        }
        loaded = emptyList()
    }
}
