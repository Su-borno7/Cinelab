package com.lagradost.cloudstream3.network

import kotlinx.coroutines.*
import okhttp3.*
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class RequestPolicyTest {
    @Test fun concurrentSearchIsTaggedAndExplicitRequestIsNot() = runBlocking {
        val entered = CountDownLatch(2)
        val client = PolicyRequests(null)
        client.baseClient = OkHttpClient.Builder().addInterceptor { chain ->
            entered.countDown()
            check(entered.await(5, TimeUnit.SECONDS))
            if (chain.request().tag(NonInteractiveRequest::class.java) != null) throw IOException("suppressed")
            Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(200).message("OK")
                .body("allowed".toByteArray().let { bytes -> ResponseBody.create(null, bytes) }).build()
        }.build()
        val search = async(Dispatchers.IO + BackgroundSearchPolicy) {
            try { client.get("https://example.org/search"); false } catch (_: IOException) { true }
        }
        val explicit = async(Dispatchers.IO) { client.get("https://example.org/detail").text }
        assertTrue(search.await())
        assertEquals("allowed", explicit.await())
    }
}
