package com.lagradost.cloudstream3.utils.downloader

import com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadItem
import com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadResumePackage

/** Explicit mirror selection must not be silently replaced by an older resume link. */
internal fun chooseDownloadPackage(
    fresh: DownloadItem,
    cached: DownloadResumePackage?,
    explicitSelection: Boolean,
): DownloadResumePackage = if (explicitSelection) DownloadResumePackage(fresh, null)
    else cached ?: DownloadResumePackage(fresh, null)
