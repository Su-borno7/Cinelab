package com.lagradost.cloudstream3.network

import kotlinx.coroutines.*
import okhttp3.*
import okhttp3.ResponseBody.Companion.toResponseBody
import com.lagradost.cloudstream3.StubApplication
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = StubApplication::class)
class RequestPolicyTest {
    @Test fun concurrentSearchIsTaggedAndExplicitRequestIsNot() = runBlocking {
        val entered = CountDownLatch(2)
        val client = PolicyRequests(null)
        client.baseClient = OkHttpClient.Builder().addInterceptor(CloudflareKiller()).addInterceptor { chain ->
            entered.countDown()
            check(entered.await(5, TimeUnit.SECONDS))
            val search = chain.request().url.encodedPath == "/search"
            assertEquals(search, chain.request().tag(NonInteractiveRequest::class.java) != null)
            Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1)
                .code(if (search) 403 else 200).message("OK")
                .header("Server", "cloudflare").body("allowed".toResponseBody()).build()
        }.build()
        val search = async(Dispatchers.IO + BackgroundSearchPolicy) {
            try { client.get("https://example.org/search"); false } catch (_: IOException) { true }
        }
        val explicit = async(Dispatchers.IO) { client.get("https://example.org/detail").text }
        assertTrue(search.await())
        assertEquals("allowed", explicit.await())
    }
}
