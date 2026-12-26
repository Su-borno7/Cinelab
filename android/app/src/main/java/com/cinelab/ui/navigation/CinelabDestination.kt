package com.cinelab.ui.navigation

import android.util.Base64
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
    //
    // IMPORTANT: providerUrl can contain '/' and other URL-unsafe characters.
    // URLEncoder produces %2F which Navigation Compose DECODES before route
    // matching, causing the route to split into extra segments and fail.
    // Base64 encoding produces only [A-Za-z0-9+/=] — we use URL_SAFE variant
    // which replaces +/ with -_ and strips = padding, making it safe for
    // Navigation path arguments.
    data object Detail : CinelabDestination(
        route = "detail/{providerName}/{providerUrl}",
        label = "Detail",
        filledIcon = CinelabIcons.Home,
        outlinedIcon = CinelabIcons.HomeOutlined,
        showInBottomNav = false,
    ) {
        fun createRoute(providerName: String, providerUrl: String): String {
            val nameEncoded = Base64.encodeToString(
                providerName.toByteArray(Charsets.UTF_8),
                Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP
            )
            val urlEncoded = Base64.encodeToString(
                providerUrl.toByteArray(Charsets.UTF_8),
                Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP
            )
            return "detail/${nameEncoded.ifEmpty { "~" }}/${urlEncoded.ifEmpty { "~" }}"
        }

        fun decodeName(encoded: String): String =
            if (encoded == "~") "" else String(Base64.decode(encoded, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP), Charsets.UTF_8)

        fun decodeUrl(encoded: String): String =
            if (encoded == "~") "" else String(Base64.decode(encoded, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP), Charsets.UTF_8)
    }

    data object Player : CinelabDestination(
        route = "player/{providerName}/{providerUrl}/{title}/{isEpisode}?parentUrl={parentUrl}&posterUrl={posterUrl}",
        label = "Player",
        filledIcon = CinelabIcons.Home,
        outlinedIcon = CinelabIcons.HomeOutlined,
        showInBottomNav = false,
    ) {
        fun createRoute(providerName: String, providerUrl: String, title: String = "", isEpisode: Boolean = false, parentUrl: String = "", posterUrl: String = ""): String {
            val nameEncoded = Base64.encodeToString(
                providerName.toByteArray(Charsets.UTF_8),
                Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP
            )
            val urlEncoded = Base64.encodeToString(
                providerUrl.toByteArray(Charsets.UTF_8),
                Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP
            )
            val titleEncoded = Base64.encodeToString(
                title.toByteArray(Charsets.UTF_8),
                Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP
            )
            val episodeEncoded = Base64.encodeToString(
                isEpisode.toString().toByteArray(Charsets.UTF_8),
                Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP
            )
            val parentEncoded = Base64.encodeToString(parentUrl.toByteArray(Charsets.UTF_8), Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
            val posterEncoded = Base64.encodeToString(posterUrl.toByteArray(Charsets.UTF_8), Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
            val query = listOfNotNull(
                parentEncoded.takeIf { it.isNotEmpty() }?.let { "parentUrl=$it" },
                posterEncoded.takeIf { it.isNotEmpty() }?.let { "posterUrl=$it" },
            ).joinToString("&").let { if (it.isEmpty()) "" else "?$it" }
            return "player/${nameEncoded.ifEmpty { "~" }}/${urlEncoded.ifEmpty { "~" }}/${titleEncoded.ifEmpty { "~" }}/$episodeEncoded$query"
        }

        fun decodeName(encoded: String): String =
            if (encoded == "~") "" else String(Base64.decode(encoded, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP), Charsets.UTF_8)

        fun decodeUrl(encoded: String): String =
            if (encoded == "~") "" else String(Base64.decode(encoded, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP), Charsets.UTF_8)

        fun decodeTitle(encoded: String): String =
            if (encoded == "~") "" else String(Base64.decode(encoded, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP), Charsets.UTF_8)

        fun decodeIsEpisode(encoded: String): Boolean =
            String(Base64.decode(encoded, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP), Charsets.UTF_8).toBoolean()
    }

    data object OfflinePlayer : CinelabDestination(
        route = "offlineplayer/{episodeId}/{title}", label = "Offline player",
        filledIcon = CinelabIcons.Home, outlinedIcon = CinelabIcons.HomeOutlined,
        showInBottomNav = false,
    ) {
        fun createRoute(episodeId: Int, title: String): String {
            val encoded = Base64.encodeToString(title.toByteArray(Charsets.UTF_8), Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
            return "offlineplayer/$episodeId/${encoded.ifEmpty { "~" }}"
        }
    }

    companion object {
        val bottomNavItems = listOf(Home, Search, Library, Downloads)
        val allTopLevel = listOf(Home, Explore, Search, Library, Downloads, Extensions, Settings)
    }
}
