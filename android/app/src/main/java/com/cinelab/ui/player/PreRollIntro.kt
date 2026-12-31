package com.cinelab.ui.player

import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import com.lagradost.cloudstream3.R
import kotlinx.coroutines.delay

/** Owns the intro player and releases it before allowing content playback. */
@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
@Composable
internal fun PreRollIntro(finishImmediately: Boolean, onFinished: () -> Unit) {
    val context = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val holder = remember {
        IntroPlayerHolder(try {
            ExoPlayer.Builder(context).build().apply {
                setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true)
            }
        } catch (_: Exception) { null })
    }
    fun finish() {
        if (holder.finished) return
        holder.finished = true
        holder.release()
        onFinished()
    }
    DisposableEffect(holder, owner) {
        val player = holder.player
        val listener = object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) { if (playbackState == Player.STATE_ENDED) finish() }
            override fun onPlayerError(error: PlaybackException) { finish() }
        }
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP) player?.pause()
            if (event == Lifecycle.Event.ON_START && !holder.finished) player?.play()
        }
        owner.lifecycle.addObserver(observer)
        try {
            if (player == null) finish() else {
                player.addListener(listener)
                player.setMediaItem(MediaItem.fromUri(Uri.parse("android.resource://${context.packageName}/${R.raw.cinelab_intro}")))
                player.prepare()
                player.playWhenReady = true
            }
        } catch (_: Exception) { finish() }
        onDispose {
            owner.lifecycle.removeObserver(observer)
            holder.release()
        }
    }
    LaunchedEffect(finishImmediately) { if (finishImmediately) finish() }
    // A broken decoder must never indefinitely block the main content.
    LaunchedEffect(holder) { delay(12_000); finish() }
    Box(Modifier.fillMaxSize().background(Color.Black).testTag("preroll-intro")) {
        AndroidView(factory = { ctx -> PlayerView(ctx).apply {
            useController = false
            setShutterBackgroundColor(android.graphics.Color.BLACK)
            resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
            player = holder.player
        } }, modifier = Modifier.fillMaxSize())
        Box(Modifier.fillMaxSize().clickable { finish() }.testTag("preroll-skip"))
    }
}

private class IntroPlayerHolder(var player: ExoPlayer?) {
    var finished = false
    fun release() {
        val current = player
        player = null
        try { current?.release() } catch (_: Exception) { }
    }
}
