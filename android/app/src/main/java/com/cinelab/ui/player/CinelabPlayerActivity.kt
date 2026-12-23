package com.cinelab.ui.player

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity
import com.lagradost.cloudstream3.R
import com.lagradost.cloudstream3.ui.player.BasicLink
import com.lagradost.cloudstream3.ui.player.GeneratorPlayer
import com.lagradost.cloudstream3.ui.player.LinkGenerator
import java.net.URLDecoder

/**
 * Standalone player activity for the new Cinelab UI.
 * Reuses the existing GeneratorPlayer fragment which has full feature parity
 * with the legacy player: source selection, subtitles, audio tracks, quality,
 * episode navigation, resume playback, etc.
 */
class CinelabPlayerActivity : AppCompatActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_cinelab_player)

        // Handle the intent data
        if (savedInstanceState == null) {
            handleIntent(intent)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(intent: Intent) {
        val data = intent.dataString
        if (data == null) {
            finish()
            return
        }

        try {
            val uri = Uri.parse(data)
            val scheme = uri.scheme
            
            if (scheme == "cloudstreamplayer") {
                // Format: cloudstreamplayer://encoded_url?name=provider_name
                val name = uri.getQueryParameter("name") ?: ""
                val url = URLDecoder.decode(uri.authority ?: "", "UTF-8")
                
                launchPlayer(url, name)
            } else {
                // Direct URL playback
                launchPlayer(data, "")
            }
        } catch (e: Exception) {
            android.util.Log.e("CinelabPlayer", "Failed to parse intent", e)
            finish()
        }
    }

    private fun launchPlayer(url: String, name: String) {
        val generator = LinkGenerator(
            listOf(BasicLink(url, name)),
            extract = true,
            id = url.hashCode()
        )

        val args = GeneratorPlayer.newInstance(generator, 0)
        val fragment = GeneratorPlayer().apply {
            arguments = args
        }
        
        supportFragmentManager.beginTransaction()
            .replace(R.id.player_container, fragment)
            .commit()
    }
}
