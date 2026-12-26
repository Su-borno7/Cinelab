package com.cinelab.ui.navigation

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class CinelabDestinationTest {
    @Test fun `empty route arguments occupy a path segment and decode`() {
        val player = CinelabDestination.Player.createRoute("", "", "") .split('/')
        assertEquals(5, player.size)
        assertTrue(player.drop(1).all { it.isNotEmpty() })
        assertEquals("", CinelabDestination.Player.decodeTitle(player[3]))
        assertEquals("", CinelabDestination.Player.decodeName(player[1]))
        assertEquals("", CinelabDestination.Player.decodeUrl(player[2]))
        val detail = CinelabDestination.Detail.createRoute("", "").split('/')
        assertEquals(3, detail.size)
        assertEquals("", CinelabDestination.Detail.decodeName(detail[1]))
        assertEquals("", CinelabDestination.Detail.decodeUrl(detail[2]))
    }

    @Test fun `encoded urls and unicode titles round trip`() {
        val name = "provider/name"
        val url = "https://example.test/path?q=a/b&x=1"
        val title = "Movie বাংলা"
        val parts = CinelabDestination.Player.createRoute(name, url, title, true).split('/')
        assertEquals(5, parts.size)
        assertEquals(name, CinelabDestination.Player.decodeName(parts[1]))
        assertEquals(url, CinelabDestination.Player.decodeUrl(parts[2]))
        assertEquals(title, CinelabDestination.Player.decodeTitle(parts[3]))
        assertTrue(CinelabDestination.Player.decodeIsEpisode(parts[4]))
    }
    @Test fun `episode parent url is safely encoded for next navigation`() {
        val parent = "https://example.test/series/a?x=1&y=বাংলা"
        val route = CinelabDestination.Player.createRoute("provider", "episode/1", "Title", true, parent)
        val encodedParent = route.substringAfter("?parentUrl=")
        assertEquals(parent, CinelabDestination.Player.decodeUrl(encodedParent))
        assertEquals(5, route.substringBefore('?').split('/').size)
    }

    @Test fun `poster and parent urls are independently encoded`() {
        val poster = "https://example.test/image/বাংলা.jpg?a=1&b=2"
        val parent = "https://example.test/show?q=a/b"
        val route = CinelabDestination.Player.createRoute("p", "episode", "Title", true, parent, poster)
        val args = route.substringAfter('?').split('&').associate { it.substringBefore('=') to it.substringAfter('=') }
        assertEquals(parent, CinelabDestination.Player.decodeUrl(args.getValue("parentUrl")))
        assertEquals(poster, CinelabDestination.Player.decodeUrl(args.getValue("posterUrl")))
    }

}
