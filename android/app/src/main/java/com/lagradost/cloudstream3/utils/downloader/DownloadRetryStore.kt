package com.lagradost.cloudstream3.utils.downloader

import android.content.Context
import com.lagradost.cloudstream3.utils.DataStore.getKey
import com.lagradost.cloudstream3.utils.DataStore.getKeys
import com.lagradost.cloudstream3.utils.DataStore.removeKey
import com.lagradost.cloudstream3.utils.DataStore.setKey
import com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadQueueWrapper

/** Retry metadata is separate from automatic recovery; it never starts work by itself. */
internal object DownloadRetryStore {
    private const val FOLDER = "cinelab_download_retry"

    fun save(context: Context, wrapper: DownloadQueueWrapper): Boolean {
        context.setKey(FOLDER, wrapper.id.toString(), wrapper)
        val saved = get(context, wrapper.id)
        return saved != null && saved.id == wrapper.id && saved.parentId == wrapper.parentId
    }

    fun get(context: Context, id: Int): DownloadQueueWrapper? =
        context.getKey(FOLDER, id.toString())

    fun all(context: Context): List<DownloadQueueWrapper> =
        context.getKeys(FOLDER).mapNotNull { context.getKey<DownloadQueueWrapper>(it) }.distinctBy { it.id }

    fun remove(context: Context, id: Int) {
        context.removeKey(FOLDER, id.toString())
    }
}
