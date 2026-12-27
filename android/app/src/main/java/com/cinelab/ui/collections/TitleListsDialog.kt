package com.cinelab.ui.collections

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.cinelab.ui.bridge.CinelabBridge
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Membership changes never remove bookmarks; adding a title bookmarks it first. */
@Composable
fun TitleListsDialog(
    store: CollectionStore,
    provider: String,
    url: String,
    title: String,
    posterUrl: String?,
    typeLabel: String?,
    onBookmarked: () -> Unit,
    onDismiss: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val key = remember(provider, url) { CollectionTitle(provider, url) }
    var lists by remember { mutableStateOf<List<TitleCollection>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var refresh by remember { mutableIntStateOf(0) }
    LaunchedEffect(store, refresh) {
        loading = true
        try {
            lists = withContext(Dispatchers.IO) { store.all() }
            error = null
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { error = "Could not load lists. Try again." }
        finally { loading = false }
    }
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text("Add to lists") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Adding a title to a list also saves it to your library.")
                if (loading) LinearProgressIndicator(Modifier.fillMaxWidth())
                val currentError = error
                if (!loading && currentError != null) {
                    Text(currentError, color = MaterialTheme.colorScheme.error)
                    TextButton(onClick = { refresh++ }) { Text("Retry") }
                } else if (!loading && lists.isEmpty()) {
                    Text("No lists yet. Create one in Library.")
                } else if (!loading) {
                    LazyColumn(Modifier.heightIn(max = 300.dp)) {
                        items(lists, key = { it.id }) { list ->
                            Row(Modifier.fillMaxWidth(), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                                Text(list.name, modifier = Modifier.weight(1f))
                                Checkbox(checked = key in list.titles, enabled = !busy,
                                    modifier = Modifier.semantics { contentDescription = "${list.name} list" },
                                    onCheckedChange = { checked ->
                                        busy = true
                                        scope.launch {
                                            var bookmarked = false
                                            try {
                                                val updated = withContext(Dispatchers.IO) {
                                                    if (checked && !CinelabBridge.isInLibrary(url, provider)) {
                                                        val result = CinelabBridge.addToLibrary(url, provider, title, posterUrl, typeLabel)
                                                        if (result !is CinelabBridge.LibraryResult.Added) throw IllegalStateException("Could not bookmark title")
                                                        bookmarked = true
                                                    }
                                                    store.setMembership(list.id, key, checked)
                                                    store.all()
                                                }
                                                lists = updated
                                                error = null
                                            } catch (e: CancellationException) { throw e }
                                            catch (_: Exception) { error = "Could not update list. The title may already be bookmarked." }
                                            finally {
                                                if (bookmarked) onBookmarked()
                                                busy = false
                                            }
                                        }
                                    })
                            }
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(enabled = !busy, onClick = onDismiss) { Text("Done") } },
    )
}
