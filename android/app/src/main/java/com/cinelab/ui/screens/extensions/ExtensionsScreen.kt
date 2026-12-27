package com.cinelab.ui.screens.extensions

import com.cinelab.ui.theme.CinelabIcons

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavHostController
import coil3.compose.AsyncImage
import com.cinelab.ui.bridge.CinelabBridge
import com.cinelab.ui.components.*
import com.cinelab.ui.theme.CinelabThemeDefaults
import com.cinelab.ui.theme.LocalCinelabColors
import androidx.compose.ui.graphics.Color
import kotlinx.coroutines.launch

/**
 * Extensions screen matching the desktop's #screen-extensions:
 * - Bridge status bar
 * - Tabs: Installed / Discover / Repositories
 * - Extension cards with toggles, update pills, remove actions
 * - Repository URL input + catalogue
 */
@Composable
fun ExtensionsScreen(navController: NavHostController) {
    val colors = LocalCinelabColors.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var selectedTab by remember { mutableIntStateOf(0) }
    var repoRefreshKey by remember { mutableIntStateOf(0) }
    var pluginRefreshKey by remember { mutableIntStateOf(0) }
    val tabs = listOf("Installed", "Discover", "Repositories")

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.background),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        // Header
        item(key = "header") {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.Bottom,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Extensions",
                        fontSize = 26.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = colors.text,
                        letterSpacing = (-0.3).sp,
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "Community extension repositories (CloudStream-compatible)",
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.textFaint,
                        letterSpacing = 1.6.sp,
                    )
                }
                Spacer(Modifier.width(8.dp))
                GhostButton(
                    text = "Reload",
                    onClick = {
                        scope.launch {
                            try {
                                val activity = context as? android.app.Activity
                                if (activity != null) {
                                    val success = CinelabBridge.reloadPlugins(activity)
                                    if (success) pluginRefreshKey++
                                    android.widget.Toast.makeText(context, if (success) "Extensions reloaded" else "Reload failed", android.widget.Toast.LENGTH_SHORT).show()
                                } else {
                                    android.widget.Toast.makeText(context, "Reload failed: no activity", android.widget.Toast.LENGTH_SHORT).show()
                                }
                            } catch (e: Exception) {
                                android.util.Log.w("ExtensionsScreen", "Reload failed: ${e.message}")
                                android.widget.Toast.makeText(context, "Reload failed: ${e.message ?: "Unknown error"}", android.widget.Toast.LENGTH_SHORT).show()
                            }
                        }
                    },
                    small = true,
                )
            }
        }

        // Bridge status bar
        item(key = "bridge-bar") {
            BridgeStatusBar(isOnline = CinelabBridge.isBridgeOnline())
        }

        // Tabs
        item(key = "tabs") {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .border(
                        width = 1.dp,
                        color = colors.borderSoft,
                        shape = RoundedCornerShape(0.dp),
                    )
                    .padding(bottom = 1.dp),
            ) {
                tabs.forEachIndexed { index, tab ->
                    val isSelected = index == selectedTab
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .clickable { selectedTab = index }
                            .padding(vertical = 12.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(
                                text = tab.uppercase(),
                                fontSize = 11.sp,
                                fontWeight = FontWeight.ExtraBold,
                                color = if (isSelected) colors.accent else colors.textMuted,
                                letterSpacing = 1.4.sp,
                            )
                            if (isSelected) {
                                Spacer(Modifier.height(4.dp))
                                Box(
                                    modifier = Modifier
                                        .width(40.dp)
                                        .height(2.dp)
                                        .background(colors.accent),
                                )
                            }
                        }
                    }
                }
            }
        }

        // Tab content
        when (selectedTab) {
            0 -> item(key = "installed") { InstalledTab(refreshKey = pluginRefreshKey) }
            1 -> item(key = "discover") { DiscoverTab(onRepoAdded = { repoRefreshKey++ }) }
            2 -> item(key = "repos") { RepositoriesTab(refreshKey = repoRefreshKey) }
        }
    }
}

@Composable
private fun BridgeStatusBar(isOnline: Boolean) {
    val colors = LocalCinelabColors.current
    val shape = RoundedCornerShape(CinelabThemeDefaults.cornerRadiusSm)

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.surface)
            .border(1.dp, colors.borderSoft, shape)
            .padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier
                .size(8.dp)
                .clip(RoundedCornerShape(99.dp))
                .background(if (isOnline) colors.ok else colors.danger),
        )
        Spacer(Modifier.width(10.dp))
        Text(
            text = if (isOnline) "Extension bridge online" else "Extension bridge offline",
            fontSize = 12.sp,
            color = colors.textMuted,
        )
    }
}

@Composable
private fun InstalledTab(refreshKey: Int = 0) {
    val colors = LocalCinelabColors.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val extensions = remember { mutableStateListOf<ExtensionItem>() }

    LaunchedEffect(refreshKey) {
        try {
            val plugins = CinelabBridge.getInstalledPlugins()
            extensions.clear()
            extensions.addAll(plugins.map { p ->
                ExtensionItem(
                    id = p.filePath,
                    name = p.name,
                    version = p.version,
                    iconUrl = p.iconUrl,
                    description = p.description,
                    repoName = p.repoName,
                    isEnabled = p.isEnabled,
                )
            })
        } catch (e: Exception) {
            android.util.Log.w("ExtensionsScreen", "Load failed: ${e.message}")
        }
    }

    Column {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = "${extensions.size} installed",
                fontSize = 10.sp,
                fontWeight = FontWeight.ExtraBold,
                color = colors.textFaint,
                letterSpacing = 1.4.sp,
            )
            GhostButton(
                text = "Update all",
                onClick = {
                    scope.launch {
                        try {
                            val activity = context as? android.app.Activity
                            val success = activity?.let { CinelabBridge.updateAllPlugins(it) } == true
                            android.widget.Toast.makeText(context, if (success) "Extensions updated" else "Update failed", android.widget.Toast.LENGTH_SHORT).show()
                            if (success) {
                                val plugins = CinelabBridge.getInstalledPlugins()
                                extensions.clear()
                                extensions.addAll(plugins.map { p -> ExtensionItem(p.filePath, p.name, p.version, p.iconUrl, p.description, p.repoName, p.isEnabled) })
                            }
                        } catch (e: Exception) {
                            android.util.Log.w("ExtensionsScreen", "Update failed: ${e.message}")
                        }
                    }
                },
                small = true,
            )
        }
        Spacer(Modifier.height(12.dp))

        if (extensions.isEmpty()) {
            EmptyState(
                title = "Nothing installed",
                description = "Go to Discover and install an extension.",
                modifier = Modifier.padding(vertical = 24.dp),
            )
        } else {
            // Calculate grid height dynamically based on number of items
            val screenWidthDp = androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp.dp
            val usableWidth = screenWidthDp - 32.dp // 16dp padding on each side
            val colWidth = 280.dp + 12.dp // minSize + spacing
            val estimatedCols = (usableWidth / colWidth).toInt().coerceAtLeast(1)
            val rowCount = (extensions.size + estimatedCols - 1) / estimatedCols
            val rowHeight = 120.dp // card height + spacing
            val gridHeight = (rowCount * rowHeight.value).dp.coerceAtLeast(200.dp)

            LazyVerticalGrid(
                columns = GridCells.Adaptive(minSize = 280.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                modifier = Modifier.height(gridHeight.coerceAtMost(800.dp)),
            ) {
                items(extensions) { ext ->
                    ExtensionCard(
                        extension = ext,
                        onToggle = {
                            scope.launch {
                                try {
                                    val newState = CinelabBridge.togglePlugin(ext.id, ext.isEnabled)
                                    if (newState != null) {
                                        val index = extensions.indexOfFirst { it.id == ext.id }
                                        if (index >= 0) extensions[index] = extensions[index].copy(isEnabled = newState)
                                    } else {
                                        android.widget.Toast.makeText(context, "Could not change extension state", android.widget.Toast.LENGTH_SHORT).show()
                                    }
                                } catch (e: Exception) {
                                    android.util.Log.w("ExtensionsScreen", "Toggle failed: ${e.message}")
                                }
                            }
                        },
                        onRemove = {
                            scope.launch {
                                try {
                                    val success = CinelabBridge.removePlugin(ext.id)
                                    if (success) {
                                        extensions.remove(ext)
                                    }
                                } catch (e: Exception) {
                                    android.util.Log.w("ExtensionsScreen", "Remove failed: ${e.message}")
                                }
                            }
                        },
                    )
                }
            }
        }
    }
}

@Composable
private fun DiscoverTab(onRepoAdded: () -> Unit = {}) {
    val colors = LocalCinelabColors.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var repoUrl by remember { mutableStateOf("") }
    var addRepoStatus by remember { mutableStateOf<String?>(null) }

    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        // Repository URL input
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OutlinedTextField(
                value = repoUrl,
                onValueChange = { repoUrl = it },
                placeholder = {
                    Text(
                        text = "Repository URL or shortcode",
                        fontSize = 12.sp,
                        color = colors.textFaint,
                    )
                },
                singleLine = true,
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = colors.accent,
                    unfocusedBorderColor = colors.border,
                    focusedTextColor = colors.text,
                    unfocusedTextColor = colors.text,
                    cursorColor = colors.accent,
                ),
                modifier = Modifier
                    .weight(1f)
                    .defaultMinSize(minHeight = 56.dp),
            )
            AccentButton(
                text = "Add",
                onClick = {
                    if (repoUrl.isNotBlank()) {
                        addRepoStatus = "Adding…"
                        scope.launch {
                            try {
                                val (success, message) = CinelabBridge.addRepository(repoUrl.trim())
                                addRepoStatus = message
                                if (success) {
                                    repoUrl = ""
                                    onRepoAdded()
                                }
                                kotlinx.coroutines.delay(5000)
                                addRepoStatus = null
                            } catch (e: Exception) {
                                addRepoStatus = "Error: ${e.message ?: "Unknown"}"
                            }
                        }
                    }
                },
            )
        }

        // Status message
        addRepoStatus?.let { status ->
            val isError = status.startsWith("Error") || status.startsWith("Failed")
                || status.startsWith("No repository") || status.startsWith("Could not")
            val isLoading = status == "Adding…"
            Text(
                text = status,
                fontSize = 11.sp,
                color = when {
                    isLoading -> colors.textMuted
                    isError -> colors.danger
                    else -> colors.ok
                },
                fontWeight = FontWeight.SemiBold,
            )
        }

        // Built-in catalogue
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(CinelabThemeDefaults.cornerRadius))
                .background(colors.surface)
                .border(1.dp, colors.borderSoft, RoundedCornerShape(CinelabThemeDefaults.cornerRadius))
                .padding(14.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column {
                    Text(
                        text = "Built-in catalogue",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Bold,
                        color = colors.text,
                    )
                    Text(
                        text = "Verified first · community sources are third-party",
                        fontSize = 9.sp,
                        color = colors.textFaint,
                        letterSpacing = 0.3.sp,
                    )
                }
                AccentButton(
                    text = "Browse repos",
                    onClick = {
                        try {
                            val intent = android.content.Intent(android.content.Intent.ACTION_VIEW,
                                android.net.Uri.parse("https://github.com/Blatzar/cloudstream-extensions"))
                            intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
                            context.startActivity(intent)
                        } catch (_: Exception) {
                            android.widget.Toast.makeText(context, "Unable to open the repositories page.", android.widget.Toast.LENGTH_SHORT).show()
                        }
                    },
                )
            }
        }

        // Tip for finding repos
        Text(
            text = "Paste a repository URL above and tap Add. Find community repos on GitHub.",
            fontSize = 10.sp,
            color = colors.textFaint,
            lineHeight = 14.sp,
        )
    }
}

@Composable
private fun RepositoriesTab(refreshKey: Int = 0) {
    val colors = LocalCinelabColors.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val repositories = remember { mutableStateListOf<RepositoryItem>() }
    var repoToRemove by remember { mutableStateOf<RepositoryItem?>(null) }

    // Load repositories from bridge (re-runs when refreshKey changes)
    LaunchedEffect(refreshKey) {
        try {
            val repos = CinelabBridge.getRepositories()
            repositories.clear()
            repositories.addAll(repos.map { r ->
                RepositoryItem(
                    url = r.url,
                    name = r.name,
                    description = r.description,
                )
            })
        } catch (e: Exception) {
            android.util.Log.w("ExtensionsScreen", "Load repos failed: ${e.message}")
        }
    }

    // Confirmation dialog for repository removal
    repoToRemove?.let { repo ->
        AlertDialog(
            onDismissRequest = { repoToRemove = null },
            title = { Text("Remove Repository", fontWeight = FontWeight.Bold) },
            text = { Text("Remove \"${repo.name}\"? Extensions from this repository will be disabled.") },
            confirmButton = {
                TextButton(onClick = {
                    scope.launch {
                        try {
                            val success = CinelabBridge.removeRepository(context, repo.url)
                            if (success) {
                                repositories.remove(repo)
                            }
                        } catch (e: Exception) {
                            android.util.Log.w("ExtensionsScreen", "Remove repo failed: ${e.message}")
                        } finally {
                            repoToRemove = null
                        }
                    }
                }) {
                    Text("Remove", color = Color(0xFFE53935))
                }
            },
            dismissButton = {
                TextButton(onClick = { repoToRemove = null }) {
                    Text("Cancel")
                }
            },
            containerColor = colors.surface,
            titleContentColor = colors.text,
            textContentColor = colors.textMuted,
        )
    }

    // Track download state per repo
    val downloadingRepos = remember { mutableStateMapOf<String, Boolean>() }

    if (repositories.isEmpty()) {
        EmptyState(
            title = "No repositories added",
            description = "Add a repository URL in the Discover tab to browse extensions.",
        )
    } else {
        // Use Column (not LazyColumn) — this is already inside the parent LazyColumn,
        // and nesting vertical LazyLists causes an infinite-height crash in Compose.
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            repositories.forEach { repo ->
                RepositoryCard(
                    repository = repo,
                    onRemove = { repoToRemove = repo },
                    onDownloadAll = {
                        val activity = context as? android.app.Activity
                        if (activity != null && downloadingRepos[repo.url] != true) {
                            downloadingRepos[repo.url] = true
                            scope.launch(kotlinx.coroutines.Dispatchers.IO) {
                                try {
                                    val count = CinelabBridge.downloadAllPluginsFromRepo(context, activity, repo.url)
                                    kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Main) {
                                        if (count > 0) {
                                            android.widget.Toast.makeText(context, "Downloaded $count extensions from ${repo.name}", android.widget.Toast.LENGTH_LONG).show()
                                        } else {
                                            android.widget.Toast.makeText(context, "No extensions found to download", android.widget.Toast.LENGTH_SHORT).show()
                                        }
                                    }
                                } catch (e: Exception) {
                                    android.util.Log.w("ExtensionsScreen", "Download all failed: ${e.message}")
                                    kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Main) {
                                        android.widget.Toast.makeText(context, "Download failed: ${e.message ?: "Unknown error"}", android.widget.Toast.LENGTH_SHORT).show()
                                    }
                                } finally {
                                    downloadingRepos[repo.url] = false
                                }
                            }
                        }
                    },
                    isDownloading = downloadingRepos[repo.url] == true,
                )
            }
        }
    }
}

@Composable
private fun ExtensionCard(
    extension: ExtensionItem,
    onToggle: () -> Unit,
    onRemove: () -> Unit,
) {
    val colors = LocalCinelabColors.current
    val shape = RoundedCornerShape(CinelabThemeDefaults.cornerRadius)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.surface)
            .border(1.dp, colors.borderSoft, shape)
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier
                    .size(44.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(colors.surface2),
                contentAlignment = Alignment.Center,
            ) {
                if (extension.iconUrl != null) {
                    AsyncImage(
                        model = extension.iconUrl,
                        contentDescription = extension.name,
                        modifier = Modifier.fillMaxSize().clip(RoundedCornerShape(8.dp)),
                    )
                } else {
                    Text(
                        text = extension.name.firstOrNull()?.uppercase() ?: "?",
                        fontSize = 20.sp,
                        fontWeight = FontWeight.Bold,
                        color = colors.textFaint,
                    )
                }
            }
            Spacer(Modifier.width(11.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = extension.name,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.text,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = extension.version,
                    fontSize = 9.sp,
                    color = colors.textFaint,
                    letterSpacing = 0.4.sp,
                )
            }
            Switch(
                checked = extension.isEnabled,
                onCheckedChange = { onToggle() },
                colors = SwitchDefaults.colors(
                    checkedThumbColor = colors.accentContrast,
                    checkedTrackColor = colors.accent,
                    uncheckedThumbColor = Color.White,
                    uncheckedTrackColor = colors.surface3,
                ),
            )
        }

        if (extension.description != null) {
            Text(
                text = extension.description,
                fontSize = 11.sp,
                color = colors.textMuted,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                lineHeight = 16.sp,
            )
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = extension.repoName,
                fontSize = 10.sp,
                color = colors.textFaint,
            )
            IconButton(onClick = onRemove, modifier = Modifier.size(48.dp)) {
                Icon(
                    CinelabIcons.Delete,
                    contentDescription = "Remove",
                    tint = colors.textMuted,
                    modifier = Modifier.size(16.dp),
                )
            }
        }
    }
}

@Composable
private fun RepositoryCard(
    repository: RepositoryItem,
    onRemove: () -> Unit,
    onDownloadAll: () -> Unit = {},
    isDownloading: Boolean = false,
) {
    val colors = LocalCinelabColors.current
    val shape = RoundedCornerShape(CinelabThemeDefaults.cornerRadius)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.surface)
            .border(1.dp, colors.borderSoft, shape)
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        // Top row: name + action buttons
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                text = repository.name,
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                color = colors.text,
                modifier = Modifier.weight(1f),
            )
            // Download all button
            if (isDownloading) {
                CircularProgressIndicator(
                    modifier = Modifier.size(20.dp),
                    strokeWidth = 2.dp,
                    color = colors.accent,
                )
                Spacer(Modifier.width(8.dp))
            } else {
                IconButton(onClick = onDownloadAll, modifier = Modifier.size(48.dp)) {
                    Icon(
                        CinelabIcons.Download,
                        contentDescription = "Download all extensions",
                        tint = colors.accent,
                        modifier = Modifier.size(18.dp),
                    )
                }
            }
            // Remove button
            IconButton(onClick = onRemove, modifier = Modifier.size(48.dp)) {
                Icon(
                    CinelabIcons.Delete,
                    contentDescription = "Remove",
                    tint = colors.textMuted,
                    modifier = Modifier.size(16.dp),
                )
            }
        }
        // URL on its own line to avoid overlap
        Text(
            text = repository.url,
            fontSize = 10.sp,
            color = colors.textFaint,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        if (repository.description != null) {
            Text(
                text = repository.description,
                fontSize = 10.sp,
                color = colors.textMuted,
            )
        }
    }
}

// ═══════════ Data models ═══════════

data class ExtensionItem(
    val id: String,
    val name: String,
    val version: String,
    val iconUrl: String?,
    val description: String?,
    val repoName: String,
    val isEnabled: Boolean,
    val hasUpdate: Boolean = false,
)

data class RepositoryItem(
    val url: String,
    val name: String,
    val description: String?,
)
