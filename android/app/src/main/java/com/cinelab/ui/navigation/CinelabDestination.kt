package com.cinelab.ui.navigation

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Explore
import androidx.compose.material.icons.filled.Extension
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.Explore
import androidx.compose.material.icons.outlined.Extension
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.ui.graphics.vector.ImageVector

/**
 * Navigation destinations matching the desktop app's top command bar:
 * Home · Explore · Search · Library · Downloads · Extensions · Settings
 *
 * On mobile, the top nav becomes a bottom navigation bar with the primary
 * destinations; Settings and Extensions are accessible from the top bar.
 */
sealed class CinelabDestination(
    val route: String,
    val label: String,
    val filledIcon: ImageVector,
    val outlinedIcon: ImageVector,
    val showInBottomNav: Boolean = true,
) {
    data object Home : CinelabDestination(
        route = "home",
        label = "Home",
        filledIcon = Icons.Filled.Home,
        outlinedIcon = Icons.Outlined.Home,
    )

    data object Explore : CinelabDestination(
        route = "explore",
        label = "Explore",
        filledIcon = Icons.Filled.Explore,
        outlinedIcon = Icons.Outlined.Explore,
    )

    data object Search : CinelabDestination(
        route = "search",
        label = "Search",
        filledIcon = Icons.Filled.Search,
        outlinedIcon = Icons.Outlined.Search,
    )

    data object Library : CinelabDestination(
        route = "library",
        label = "Library",
        filledIcon = Icons.Filled.Bookmark,
        outlinedIcon = Icons.Outlined.BookmarkBorder,
    )

    data object Downloads : CinelabDestination(
        route = "downloads",
        label = "Downloads",
        filledIcon = Icons.Filled.Download,
        outlinedIcon = Icons.Outlined.Download,
    )

    data object Extensions : CinelabDestination(
        route = "extensions",
        label = "Extensions",
        filledIcon = Icons.Filled.Extension,
        outlinedIcon = Icons.Outlined.Extension,
        showInBottomNav = false,
    )

    data object Settings : CinelabDestination(
        route = "settings",
        label = "Settings",
        filledIcon = Icons.Filled.Settings,
        outlinedIcon = Icons.Outlined.Settings,
        showInBottomNav = false,
    )

    // Sub-screens (not in bottom nav)
    data object Detail : CinelabDestination(
        route = "detail/{providerName}/{providerUrl}",
        label = "Detail",
        filledIcon = Icons.Filled.Home,
        outlinedIcon = Icons.Outlined.Home,
        showInBottomNav = false,
    ) {
        fun createRoute(providerName: String, providerUrl: String): String =
            "detail/${java.net.URLEncoder.encode(providerName, "UTF-8")}/${java.net.URLEncoder.encode(providerUrl, "UTF-8")}"
    }

    companion object {
        val bottomNavItems = listOf(Home, Search, Library, Downloads)
        val allTopLevel = listOf(Home, Explore, Search, Library, Downloads, Extensions, Settings)
    }
}
