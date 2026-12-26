package com.cinelab.ui.downloads

import android.content.Context
import com.lagradost.cloudstream3.APIHolder
import com.lagradost.cloudstream3.AnimeLoadResponse
import com.lagradost.cloudstream3.MovieLoadResponse
import com.lagradost.cloudstream3.TvSeriesLoadResponse
import com.lagradost.cloudstream3.mvvm.Resource
import com.lagradost.cloudstream3.ui.APIRepository
import com.lagradost.cloudstream3.ui.result.ResultEpisode
import com.lagradost.cloudstream3.ui.result.buildResultEpisode
import com.lagradost.cloudstream3.ui.result.getId
import com.lagradost.cloudstream3.utils.ExtractorLink
import com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadQueueItem
import com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadQueueWrapper
import com.lagradost.cloudstream3.utils.downloader.DownloadQueueManager
import java.util.Collections

/** The extractor objects are retained intact: URLs, headers, DRM and audio metadata matter. */
internal object DownloadPickerBackend {
    internal fun seriesEpisodeId(parentId: Int, season: Int?, number: Int): Int =
        parentId + (season?.times(100_000) ?: 0) + number + 1

    internal fun animeEpisodeId(parentId: Int, season: Int?, number: Int, version: Int): Int =
        parentId + number + version * 1_000_000 + (season?.times(10_000) ?: 0)

    data class Target(val label: String, val item: DownloadQueueItem)
    data class Title(val repository: APIRepository, val targets: List<Target>)
    sealed interface LoadResult {
        data class Ready(val title: Title) : LoadResult
        data object MissingProvider : LoadResult
        data object Failed : LoadResult
        data object Empty : LoadResult
    }

    @Suppress("DEPRECATION_ERROR")
    suspend fun load(provider: String, url: String): LoadResult {
        val api = APIHolder.apis.firstOrNull { it.name == provider } ?: return LoadResult.MissingProvider
        val repo = APIRepository(api)
        val response = (repo.load(url) as? Resource.Success)?.value ?: return LoadResult.Failed
        val parentId = response.getId()
        fun target(episode: ResultEpisode, label: String, isMovie: Boolean): Target = Target(label,
            DownloadQueueItem(episode, isMovie, response.name, response.type, response.posterUrl,
                response.apiName, parentId, response.url))
        val targets = when (response) {
            is MovieLoadResponse -> {
                val episode = buildResultEpisode(response.name, response.name, null, 0, data = response.dataUrl ?: response.url,
                    apiName = response.apiName, id = parentId, index = 0, tvType = response.type, parentId = parentId)
                listOf(target(episode, response.name, true))
            }
            is TvSeriesLoadResponse -> response.episodes.sortedBy {
                (it.season?.times(10_000) ?: 0) + (it.episode ?: 0)
            }.mapIndexed { index, ep ->
                val number = ep.episode ?: index + 1
                val id = seriesEpisodeId(parentId, ep.season, number)
                val result = buildResultEpisode(response.name, ep.name, ep.posterUrl, number, ep.season,
                    ep.season, ep.data, response.apiName, id, index, tvType = response.type, parentId = parentId)
                target(result, "Season ${ep.season ?: 1} · Episode $number${ep.name?.let { " · $it" } ?: ""}", false)
            }.distinctBy { it.item.episode.id }
            is AnimeLoadResponse -> response.episodes.entries.flatMap { (indexer, episodes) ->
                episodes.mapIndexed { index, ep ->
                    val number = ep.episode ?: index + 1
                    val id = animeEpisodeId(parentId, ep.season, number, indexer.id)
                    val result = buildResultEpisode(response.name, ep.name, ep.posterUrl, number, ep.season,
                        ep.season, ep.data, response.apiName, id, index, tvType = response.type, parentId = parentId)
                    target(result, "${if (indexer.id == 0) "Episodes" else "Version ${indexer.id}"} · Episode $number${ep.name?.let { " · $it" } ?: ""}", false)
                }
            }.distinctBy { it.item.episode.id }
            else -> emptyList()
        }
        return if (targets.isEmpty()) LoadResult.Empty else LoadResult.Ready(Title(repo, targets))
    }

    data class SourceResult(val links: List<ExtractorLink>, val succeeded: Boolean)

    suspend fun sources(title: Title, target: Target): SourceResult {
        val links = Collections.synchronizedList(mutableListOf<ExtractorLink>())
        val succeeded = title.repository.loadLinks(target.item.episode.data, isCasting = false,
            subtitleCallback = {}, callback = { links.add(it) })
        return SourceResult(synchronized(links) { links.toList().sortedByDescending { it.quality } }, succeeded)
    }

    sealed interface SubmitResult {
        data class Unsupported(val reason: String) : SubmitResult
        data class Queue(val result: DownloadQueueManager.EnqueueResult) : SubmitResult
    }

    internal fun submit(item: DownloadQueueItem, link: ExtractorLink,
                        enqueue: (DownloadQueueWrapper) -> DownloadQueueManager.EnqueueResult): SubmitResult {
        val policy = DownloadSourcePolicy.check(link)
        if (policy != DownloadSourcePolicy.Result.DIRECT_MP4_CANDIDATE) return SubmitResult.Unsupported(policy.message)
        return SubmitResult.Queue(enqueue(item.copy(links = listOf(link)).toWrapper()))
    }

    fun submit(context: Context, target: Target, link: ExtractorLink): SubmitResult =
        submit(target.item, link) { DownloadQueueManager.tryAddToQueue(context, it) }
}
