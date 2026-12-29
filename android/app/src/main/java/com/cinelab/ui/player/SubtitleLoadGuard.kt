package com.cinelab.ui.player

/** Only a terminal error from the still-selected request may clear the selection. */
internal fun isActiveSubtitleFailure(
    started: Pair<Long, String>?, revision: Long, selectedId: String?, terminal: Boolean,
): Boolean = terminal && started != null && started.first == revision && started.second == selectedId
