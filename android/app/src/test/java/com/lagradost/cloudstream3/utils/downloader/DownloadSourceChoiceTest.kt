package com.lagradost.cloudstream3.utils.downloader

import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadEpisodeMetadata
import com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadItem
import com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadResumePackage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

class DownloadSourceChoiceTest {
    @Test fun `explicit choice replaces cached resume while automatic queue preserves it`() {
        val episode = DownloadEpisodeMetadata(12, 10, "Title", "Provider", null, null, null, null, TvType.Movie)
        val fresh = DownloadItem("new", "folder", episode, emptyList())
        val cached = DownloadResumePackage(DownloadItem("old", "folder", episode, emptyList()), 2)
        val selected = chooseDownloadPackage(fresh, cached, true)
        assertSame(fresh, selected.item)
        assertNull(selected.linkIndex)
        assertSame(cached, chooseDownloadPackage(fresh, cached, false))
        assertEquals(fresh, chooseDownloadPackage(fresh, null, false).item)
    }
}
