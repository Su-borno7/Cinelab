package com.cinelab.ui.navigation

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.Crossfade
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.core.view.WindowCompat
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavDestination.Companion.hierarchy
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.cinelab.ui.screens.home.HomeScreen
import com.cinelab.ui.screens.search.SearchScreen
import com.cinelab.ui.screens.library.LibraryScreen
import com.cinelab.ui.screens.downloads.DownloadsScreen
import com.cinelab.ui.screens.extensions.ExtensionsScreen
import com.cinelab.ui.screens.settings.SettingsScreen
import com.cinelab.ui.screens.explore.ExploreScreen
import com.cinelab.ui.screens.detail.DetailScreen
import com.cinelab.ui.screens.player.PlayerScreen
import com.cinelab.ui.player.DesktopPlayerScreen
import com.cinelab.ui.theme.CinelabThemeDefaults
import com.cinelab.ui.theme.CinelabThemeMode
import com.cinelab.ui.theme.LocalCinelabColors
import com.cinelab.ui.theme.LocalSnackbarHost

/**
 * Main application shell — mirrors the desktop's frameless window with
 * a branded top bar + navigation, adapted for Android as:
 * - Top app bar with Cinelab brand + extensions/settings icons
 * - Bottom navigation bar for primary destinations
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CinelabNavShell(
    onThemeChanged: (CinelabThemeMode, Int) -> Unit = { _, _ -> },
) {
    val navController = rememberNavController()
    val colors = LocalCinelabColors.current
    val context = androidx.compose.ui.platform.LocalContext.current
    val backStackEntry by navController.currentBackStackEntryAsState()
    val currentDestination = backStackEntry?.destination

    // Synchronously update WindowStateManager route on navigation changes
    // Uses NavController listener to update BEFORE Activity callbacks fire
    // This closes the timing gap where playerActive isn't set yet
    DisposableEffect(navController) {
        val listener = androidx.navigation.NavController.OnDestinationChangedListener { _, destination, _ ->
            // Update route synchronously to protect against Activity callbacks
            com.cinelab.ui.player.WindowStateManager.updateCurrentRoute(destination.route)
        }
        navController.addOnDestinationChangedListener(listener)
        
        // Set initial route from NavController's actual state, not Compose snapshot
        // This avoids overwriting with potentially stale snapshot data
        com.cinelab.ui.player.WindowStateManager.updateCurrentRoute(navController.currentDestination?.route)
        
        onDispose {
            navController.removeOnDestinationChangedListener(listener)
            // Clear route when navigation owner is disposed to avoid stale state
            com.cinelab.ui.player.WindowStateManager.updateCurrentRoute(null)
        }
    }

    // Check window state restoration on navigation changes
    // This handles cases where player exits to Detail or other screens
    // and the controller becomes available after navigation
    LaunchedEffect(currentDestination) {
        val activity = context as? android.app.Activity
        activity?.let { act ->
            val route = currentDestination?.route
            com.cinelab.ui.player.WindowStateManager.checkAndRestore(act, route)
        }
    }
    
    // Retry restoration while pending and not on player screen
    // This handles cases where controller becomes available after navigation
    // but no further navigation/resume/focus events occur
    // Only runs when restoration is actually needed, not continuously
    // Includes currentDestination in dependencies to use current route during retries
    LaunchedEffect(
        com.cinelab.ui.player.WindowStateManager.restorationNeeded,
        currentDestination
    ) {
        if (!com.cinelab.ui.player.WindowStateManager.restorationNeeded) {
            return@LaunchedEffect // Exit early if nothing is pending
        }
        
        val activity = context as? android.app.Activity
        activity?.let { act ->
            while (com.cinelab.ui.player.WindowStateManager.restorationNeeded) {
                kotlinx.coroutines.delay(500) // Check every 500ms
                
                // Only retry if player is not active
                if (!com.cinelab.ui.player.WindowStateManager.isPlayerActive()) {
                    // Use current destination (captured in closure, updated on recomposition)
                    val route = currentDestination?.route
                    com.cinelab.ui.player.WindowStateManager.checkAndRestore(act, route)
                    
                    // Exit loop if restoration succeeded
                    if (!com.cinelab.ui.player.WindowStateManager.restorationNeeded) {
                        break
                    }
                }
            }
        }
    }

    // Keep bar appearance in sync with the app palette, without changing player window management.
    SideEffect {
        val activity = context as? android.app.Activity
        val route = currentDestination?.route
        if (activity != null && route != CinelabDestination.Player.route && route != CinelabDestination.OfflinePlayer.route) {
            val window = activity.window
            val controller = WindowCompat.getInsetsController(window, window.decorView)
            controller.isAppearanceLightStatusBars = colors.isLight
            controller.isAppearanceLightNavigationBars = colors.isLight
            @Suppress("DEPRECATION")
            window.navigationBarColor = colors.background.toArgb()
            if (android.os.Build.VERSION.SDK_INT >= 29) window.isNavigationBarContrastEnforced = false
        }
    }

    // Determine if we should show the bottom bar (hide on detail/player screens)
    val showBottomBar = CinelabDestination.bottomNavItems.any { dest ->
        currentDestination?.hierarchy?.any { it.route == dest.route } == true
    }

    // Determine if we should show the top bar (hide on detail and player screens)
    val showTopBar = currentDestination?.route != CinelabDestination.Detail.route &&
                     currentDestination?.route != CinelabDestination.Player.route &&
                     currentDestination?.route != CinelabDestination.OfflinePlayer.route

    // Shared snackbar host — any screen can show messages through LocalSnackbarHost
    val snackbarHostState = remember { SnackbarHostState() }

    com.cinelab.ui.updates.UpdatePromptHost(
        isPlayer = currentDestination?.route == CinelabDestination.Player.route ||
            currentDestination?.route == CinelabDestination.OfflinePlayer.route,
        snackbar = snackbarHostState,
    ) { requestUpdateCheck ->
    CompositionLocalProvider(LocalSnackbarHost provides snackbarHostState) {
    Scaffold(
        topBar = {
            if (showTopBar) CinelabTopBar(navController, currentDestination?.route)
        },
        bottomBar = {
            AnimatedVisibility(
                visible = showBottomBar,
                enter = slideInVertically(initialOffsetY = { it }) + fadeIn(),
                exit = slideOutVertically(targetOffsetY = { it }) + fadeOut(),
            ) {
                CinelabBottomBar(navController, currentDestination?.route)
            }
        },
        snackbarHost = {
            SnackbarHost(hostState = snackbarHostState) { data ->
                Snackbar(
                    snackbarData = data,
                    containerColor = colors.surface2,
                    contentColor = colors.text,
                    actionColor = colors.accent,
                )
            }
        },
        containerColor = colors.background,
        contentColor = colors.text,
    ) { paddingValues ->
        NavHost(
            navController = navController,
            startDestination = CinelabDestination.Home.route,
            modifier = Modifier
                .padding(paddingValues)
                .consumeWindowInsets(paddingValues)
                .then(if (currentDestination?.route == CinelabDestination.Player.route || currentDestination?.route == CinelabDestination.OfflinePlayer.route) Modifier else Modifier.imePadding()),
        ) {
            composable(CinelabDestination.Home.route) { HomeScreen(navController) }
            composable(CinelabDestination.Explore.route) { ExploreScreen(navController) }
            composable(CinelabDestination.Search.route) { SearchScreen(navController) }
            composable(CinelabDestination.Library.route) { LibraryScreen(navController) }
            composable(CinelabDestination.Downloads.route) { DownloadsScreen(navController) }
            composable(CinelabDestination.Extensions.route) { ExtensionsScreen(navController) }
            composable(CinelabDestination.Settings.route) { SettingsScreen(navController, onThemeChanged, requestUpdateCheck) }
            composable(CinelabDestination.Detail.route) { backStack ->
                val nameArg = backStack.arguments?.getString("providerName") ?: ""
                val urlArg = backStack.arguments?.getString("providerUrl") ?: ""
                DetailScreen(
                    navController = navController,
                    initialProviderName = try { CinelabDestination.Detail.decodeName(nameArg) } catch (_: Exception) { nameArg },
                    initialProviderUrl = try { CinelabDestination.Detail.decodeUrl(urlArg) } catch (_: Exception) { urlArg },
                    groupPayload = backStack.savedStateHandle.get<String>(com.cinelab.ui.sources.SOURCE_GROUP_STATE),
                )
            }
            composable(CinelabDestination.OfflinePlayer.route) { backStack ->
                val id = backStack.arguments?.getString("episodeId")?.toIntOrNull()
                val encodedTitle = backStack.arguments?.getString("title") ?: "~"
                val title = try { CinelabDestination.Player.decodeTitle(encodedTitle) } catch (_: Exception) { "Download" }
                val extractor = remember(id, context) {
                    com.cinelab.ui.player.PlayerLinkExtractor { _, _, _ ->
                        val info = id?.let { com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager.getDownloadFileInfo(context, it) }
                        val uri = id?.let { com.lagradost.cloudstream3.utils.downloader.DownloadCompletion.playableUri(context, it, info) }
                        if (uri == null) null
                        else listOf(com.cinelab.ui.bridge.CinelabBridge.ExtractedLink(
                            url = uri.toString(), name = "Offline", referer = "", quality = 0,
                            headers = emptyMap(), type = "VIDEO"
                        ))
                    }
                }
                DesktopPlayerScreen(providerName = "", providerUrl = "", title = title,
                    linkExtractor = extractor, rememberProgress = false, onBack = { navController.popBackStack() })
            }
            composable(CinelabDestination.Player.route, arguments = listOf(
                androidx.navigation.navArgument("parentUrl") { defaultValue = "~" },
                androidx.navigation.navArgument("posterUrl") { defaultValue = "~" }
            )) { backStack ->
                val nameArg = backStack.arguments?.getString("providerName") ?: ""
                val urlArg = backStack.arguments?.getString("providerUrl") ?: ""
                val titleArg = backStack.arguments?.getString("title") ?: ""
                val episodeArg = backStack.arguments?.getString("isEpisode") ?: "false"
                val providerName = try { CinelabDestination.Player.decodeName(nameArg) } catch (_: Exception) { nameArg }
                val providerUrl = try { CinelabDestination.Player.decodeUrl(urlArg) } catch (_: Exception) { urlArg }
                val title = try { CinelabDestination.Player.decodeTitle(titleArg) } catch (_: Exception) { titleArg }
                val isEpisode = try { CinelabDestination.Player.decodeIsEpisode(episodeArg) } catch (_: Exception) { false }
                val parentArg = backStack.arguments?.getString("parentUrl") ?: "~"
                val parentUrl = try { CinelabDestination.Player.decodeUrl(parentArg) } catch (_: Exception) { "" }
                val posterArg = backStack.arguments?.getString("posterUrl") ?: "~"
                val posterUrl = try { CinelabDestination.Player.decodeUrl(posterArg) } catch (_: Exception) { "" }
                val groupPayload = backStack.savedStateHandle.get<String>(com.cinelab.ui.sources.SOURCE_GROUP_STATE)
                val sourceGroup = remember(groupPayload) { com.cinelab.ui.sources.parseSourceGroup(groupPayload) }
                val health = remember(context) { com.cinelab.ui.sources.SourceHealthStore(context) }
                val season = backStack.savedStateHandle.get<String>(com.cinelab.ui.sources.SOURCE_SEASON_STATE)
                val episode = backStack.savedStateHandle.get<Int>(com.cinelab.ui.sources.SOURCE_EPISODE_STATE)
                val tried = backStack.savedStateHandle.get<ArrayList<String>>(com.cinelab.ui.sources.SOURCE_TRIED_STATE).orEmpty()
                val backupResolver: (suspend () -> Boolean)? = if (sourceGroup == null || sourceGroup.sources.size < 2) null else suspend {
                        val alreadyTried = (tried + providerName).distinct()
                        val ordered = com.cinelab.ui.sources.rankSources(
                            sourceGroup.sources.filterNot { it.name in alreadyTried }, { it.name }, health::health, null)
                        var navigated = false
                        for (source in ordered) {
                            val backupUrl = if (!isEpisode) source.url else {
                                if (season == null || episode == null) continue
                                val detail = kotlinx.coroutines.withTimeoutOrNull(10_000L) {
                                    kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                                        com.cinelab.ui.bridge.CinelabBridge.loadDetail(context, source.name, source.url)
                                    }
                                }
                                detail?.let { com.cinelab.ui.sources.backupEpisodeUrl(it, season, episode) } ?: continue
                            }
                            navController.navigate(CinelabDestination.Player.createRoute(
                                source.name, backupUrl, title, isEpisode, if (isEpisode) source.url else "", posterUrl)) {
                                popUpTo(CinelabDestination.Player.route) { inclusive = true }
                            }
                            navController.currentBackStackEntry?.savedStateHandle?.apply {
                                set(com.cinelab.ui.sources.SOURCE_GROUP_STATE, groupPayload)
                                set(com.cinelab.ui.sources.SOURCE_TRIED_STATE, ArrayList(alreadyTried))
                                if (season != null && episode != null) {
                                    set(com.cinelab.ui.sources.SOURCE_SEASON_STATE, season)
                                    set(com.cinelab.ui.sources.SOURCE_EPISODE_STATE, episode)
                                }
                            }
                            navigated = true
                            break
                        }
                        navigated
                }

                var nextEpisodeRequested by remember(backStack) { mutableStateOf(false) }
                DesktopPlayerScreen(
                    providerName = providerName,
                    providerUrl = providerUrl,
                    title = title,
                    isEpisode = isEpisode,
                    parentUrl = parentUrl,
                    posterUrl = posterUrl,
                    isBackupAttempt = tried.isNotEmpty(),
                    onExtractionFinished = if (sourceGroup == null) null else { success, elapsed ->
                        health.record(providerName, success, elapsed)
                    },
                    tryBackupSource = backupResolver,
                    onNextEpisode = nextEpisode@{ url, nextTitle, nextSeason, nextNumber ->
                        if (nextEpisodeRequested || navController.currentBackStackEntry != backStack) return@nextEpisode
                        nextEpisodeRequested = true
                        navController.navigate(CinelabDestination.Player.createRoute(providerName, url, nextTitle, true, parentUrl, posterUrl)) {
                            popUpTo(CinelabDestination.Player.route) { inclusive = true }
                        }
                        if (groupPayload != null && nextSeason != null && nextNumber != null) {
                            navController.currentBackStackEntry?.savedStateHandle?.apply {
                                set(com.cinelab.ui.sources.SOURCE_GROUP_STATE, groupPayload)
                                set(com.cinelab.ui.sources.SOURCE_SEASON_STATE, nextSeason)
                                set(com.cinelab.ui.sources.SOURCE_EPISODE_STATE, nextNumber)
                            }
                        }
                    },
                    onBack = { navController.popBackStack() }
                )
            }
        }
    }
    } // end CompositionLocalProvider
    } // end UpdatePromptHost
}

/**
 * Top bar matching the desktop's command bar — brand mark on the left,
 * Extensions & Settings icons on the right.
 */
@Composable
private fun CinelabTopBar(
    navController: NavHostController,
    currentRoute: String?,
) {
    val colors = LocalCinelabColors.current

    Surface(
        color = colors.backgroundElevated,
        shadowElevation = 0.dp,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .statusBarsPadding()
                .height(56.dp)
                .padding(horizontal = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (currentRoute != null && currentRoute != CinelabDestination.Home.route) {
                IconButton(modifier = Modifier.size(48.dp), onClick = {
                    if (!navController.popBackStack()) {
                        navController.navigate(CinelabDestination.Home.route) { launchSingleTop = true }
                    }
                }) {
                    Icon(com.cinelab.ui.theme.CinelabIcons.ArrowBack, contentDescription = "Back", tint = colors.text)
                }
            }
            // Compact cinema mark and wordmark share one baseline and leave room for navigation.
            Row(modifier = Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
                androidx.compose.foundation.Image(
                    painter = androidx.compose.ui.res.painterResource(com.lagradost.cloudstream3.R.drawable.cinelab_brand),
                    contentDescription = "Cinelab logo",
                    modifier = Modifier.size(30.dp).clip(RoundedCornerShape(9.dp)),
                )
                Spacer(Modifier.width(7.dp))
                Column {
                    Text("CINELAB", color = colors.text, fontSize = 12.sp,
                        fontWeight = FontWeight.Black, letterSpacing = 1.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text("YOUR CINEMA", color = colors.accent, fontSize = 7.sp,
                        fontWeight = FontWeight.Bold, letterSpacing = 0.7.sp, maxLines = 1)
                }
            }

            // Extensions button
            TopBarIconButton(
                icon = CinelabDestination.Extensions,
                isActive = currentRoute == CinelabDestination.Extensions.route,
                onClick = {
                    navController.navigate(CinelabDestination.Extensions.route) {
                        popUpTo(navController.graph.findStartDestination().id) { saveState = true }
                        launchSingleTop = true
                        restoreState = true
                    }
                },
            )

            // Explore button
            TopBarIconButton(
                icon = CinelabDestination.Explore,
                isActive = currentRoute == CinelabDestination.Explore.route,
                onClick = {
                    navController.navigate(CinelabDestination.Explore.route) {
                        popUpTo(navController.graph.findStartDestination().id) { saveState = true }
                        launchSingleTop = true
                        restoreState = true
                    }
                },
            )

            // Settings button
            TopBarIconButton(
                icon = CinelabDestination.Settings,
                isActive = currentRoute == CinelabDestination.Settings.route,
                onClick = {
                    navController.navigate(CinelabDestination.Settings.route) {
                        popUpTo(navController.graph.findStartDestination().id) { saveState = true }
                        launchSingleTop = true
                        restoreState = true
                    }
                },
            )
        }
    }

    // Subtle bottom border
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(1.dp)
            .background(colors.borderSoft)
    )
}

@Composable
private fun TopBarIconButton(
    icon: CinelabDestination,
    isActive: Boolean,
    onClick: () -> Unit,
) {
    val colors = LocalCinelabColors.current
    val tint = if (isActive) colors.accent else colors.textMuted

    Box(
        modifier = Modifier
            .size(48.dp)
            .clip(RoundedCornerShape(CinelabThemeDefaults.cornerRadiusSm))
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = if (isActive) icon.filledIcon else icon.outlinedIcon,
            contentDescription = icon.label,
            tint = tint,
            modifier = Modifier.size(20.dp),
        )
    }
}

/**
 * Bottom navigation bar — primary destinations as in the desktop's top nav,
 * adapted for thumb-friendly mobile use.
 */
@Composable
private fun CinelabBottomBar(
    navController: NavHostController,
    currentRoute: String?,
) {
    val colors = LocalCinelabColors.current

    NavigationBar(
        containerColor = colors.backgroundElevated,
        contentColor = colors.text,
        tonalElevation = 0.dp,
    ) {
        CinelabDestination.bottomNavItems.forEach { dest ->
            val isSelected = currentRoute == dest.route

            NavigationBarItem(
                icon = {
                    Icon(
                        imageVector = if (isSelected) dest.filledIcon else dest.outlinedIcon,
                        contentDescription = dest.label,
                        modifier = Modifier.size(22.dp),
                    )
                },
                label = {
                    Text(
                        text = dest.label,
                        fontSize = 10.sp,
                        fontWeight = if (isSelected) FontWeight.Bold else FontWeight.SemiBold,
                        letterSpacing = 0.3.sp,
                    )
                },
                selected = isSelected,
                onClick = {
                    navController.navigate(dest.route) {
                        popUpTo(navController.graph.findStartDestination().id) { saveState = true }
                        launchSingleTop = true
                        restoreState = true
                    }
                },
                colors = NavigationBarItemDefaults.colors(
                    selectedIconColor = colors.accent,
                    selectedTextColor = colors.accent,
                    unselectedIconColor = colors.textMuted,
                    unselectedTextColor = colors.textMuted,
                    indicatorColor = Color.Transparent,
                ),
            )
        }
    }
}
