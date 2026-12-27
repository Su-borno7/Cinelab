package com.cinelab.ui.sources

import kotlinx.coroutines.CancellationException

/** Always try the requested source once, then unique backups ordered by health. */
internal fun fallbackOrder(requested: ProviderSource, candidates: List<ProviderSource>, health: (String) -> SourceHealth): List<ProviderSource> {
    val backups = candidates.filter { it.name != requested.name }.distinctBy { it.name }
    return listOf(requested) + rankSources(backups, { it.name }, health, null)
}

internal data class SourceAttempt<T>(val source: ProviderSource, val value: T)

/** Exceptions from a provider are failures; cancellation is never turned into fallback. */
internal suspend fun <T : Any> firstSuccessfulSource(
    sources: List<ProviderSource>,
    onAttempt: (index: Int, source: ProviderSource) -> Unit = { _, _ -> },
    load: suspend (ProviderSource) -> T?,
): SourceAttempt<T>? {
    sources.forEachIndexed { index, source ->
        onAttempt(index, source)
        val value = try { load(source) } catch (cancelled: CancellationException) { throw cancelled } catch (_: Exception) { null }
        if (value != null) return SourceAttempt(source, value)
    }
    return null
}
