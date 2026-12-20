package com.cinelab.ui.navigation

import androidx.compose.ui.graphics.vector.ImageVector
import com.cinelab.ui.theme.CinelabIcons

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
        filledIcon = CinelabIcons.Home,
        outlinedIcon = CinelabIcons.HomeOutlined,
    )

    data object Explore : CinelabDestination(
        route = "explore",
        label = "Explore",
        filledIcon = CinelabIcons.Explore,
        outlinedIcon = CinelabIcons.ExploreOutlined,
    )

    data object Search : CinelabDestination(
        route = "search",
        label = "Search",
        filledIcon = CinelabIcons.Search,
        outlinedIcon = CinelabIcons.Search,
    )

    data object Library : CinelabDestination(
        route = "library",
        label = "Library",
        filledIcon = CinelabIcons.Bookmark,
        outlinedIcon = CinelabIcons.BookmarkBorder,
    )

    data object Downloads : CinelabDestination(
        route = "downloads",
        label = "Downloads",
        filledIcon = CinelabIcons.Download,
        outlinedIcon = CinelabIcons.DownloadOutlined,
    )

    data object Extensions : CinelabDestination(
        route = "extensions",
        label = "Extensions",
        filledIcon = CinelabIcons.Extension,
        outlinedIcon = CinelabIcons.ExtensionOutlined,
        showInBottomNav = false,
    )

    data object Settings : CinelabDestination(
        route = "settings",
        label = "Settings",
        filledIcon = CinelabIcons.Settings,
        outlinedIcon = CinelabIcons.SettingsOutlined,
        showInBottomNav = false,
    )

    // Sub-screens (not in bottom nav)
    data object Detail : CinelabDestination(
        route = "detail/{providerName}/{providerUrl}",
        label = "Detail",
        filledIcon = CinelabIcons.Home,
        outlinedIcon = CinelabIcons.HomeOutlined,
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
