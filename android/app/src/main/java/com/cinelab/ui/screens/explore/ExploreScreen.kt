package com.cinelab.ui.screens.explore

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavHostController
import com.cinelab.ui.components.EmptyState
import com.cinelab.ui.navigation.CinelabDestination
import com.cinelab.ui.theme.LocalCinelabColors

/** Explore has no TMDB data source in the Compose app yet. */
@Composable
fun ExploreScreen(navController: NavHostController) {
    val colors = LocalCinelabColors.current
    Column(
        modifier = Modifier.fillMaxSize().background(colors.background).padding(horizontal = 16.dp),
    ) {
        Spacer(Modifier.height(16.dp))
        Text("Explore", fontSize = 26.sp, fontWeight = FontWeight.ExtraBold, color = colors.text)
        EmptyState(
            title = "Explore is not available yet",
            description = "Browse titles using Search while TMDB discovery is being developed.",
            ctaText = "Go to Search",
            onCta = { navController.navigate(CinelabDestination.Search.route) { launchSingleTop = true } },
        )
    }
}
