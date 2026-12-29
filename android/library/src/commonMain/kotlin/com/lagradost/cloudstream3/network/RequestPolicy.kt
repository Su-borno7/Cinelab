package com.lagradost.cloudstream3.network

import com.lagradost.nicehttp.CacheInterceptor
import com.lagradost.nicehttp.NiceFile
import com.lagradost.nicehttp.NiceResponse
import com.lagradost.nicehttp.Requests
import com.lagradost.nicehttp.Requests.Companion.await
import com.lagradost.nicehttp.ResponseParser
import com.lagradost.nicehttp.ignoreAllSSLErrors
import com.lagradost.nicehttp.requestCreator
import kotlinx.coroutines.currentCoroutineContext
import okhttp3.Interceptor
import okhttp3.RequestBody
import java.util.concurrent.TimeUnit
import kotlin.coroutines.AbstractCoroutineContextElement
import kotlin.coroutines.CoroutineContext

/** This policy belongs to a coroutine tree, never to a provider, host, or global client. */
object BackgroundSearchPolicy : AbstractCoroutineContextElement(Key) {
    object Key : CoroutineContext.Key<BackgroundSearchPolicy>
}

/** Local OkHttp request tag. It is not a header and is never sent over the network. */
class NonInteractiveRequest private constructor() {
    companion object { val instance = NonInteractiveRequest() }
}

/** Preserve ordinary NiceHttp behavior; tag only calls made from a background search. */
class PolicyRequests(responseParser: ResponseParser?) : Requests(responseParser = responseParser) {
    override suspend fun custom(
        method: String, url: String, headers: Map<String, String>, referer: String?,
        params: Map<String, String>, cookies: Map<String, String>, data: Map<String, String>?,
        files: List<NiceFile>?, json: Any?, requestBody: RequestBody?, allowRedirects: Boolean,
        cacheTime: Int, cacheUnit: TimeUnit, timeout: Long, interceptor: Interceptor?,
        verify: Boolean, responseParser: ResponseParser?,
    ): NiceResponse {
        if (currentCoroutineContext()[BackgroundSearchPolicy.Key] == null) {
            return super.custom(method, url, headers, referer, params, cookies, data, files, json,
                requestBody, allowRedirects, cacheTime, cacheUnit, timeout, interceptor, verify, responseParser)
        }
        val client = baseClient.newBuilder()
            .followRedirects(allowRedirects).followSslRedirects(allowRedirects)
            .addNetworkInterceptor(CacheInterceptor()).callTimeout(timeout, TimeUnit.SECONDS)
        if (timeout > 0) client.connectTimeout(timeout, TimeUnit.SECONDS)
            .writeTimeout(timeout, TimeUnit.SECONDS).readTimeout(timeout, TimeUnit.SECONDS)
        if (!verify) client.ignoreAllSSLErrors()
        // Must precede even interceptors installed on baseClient by plugins.
        client.interceptors().add(0, Interceptor { chain ->
            chain.proceed(chain.request().newBuilder().tag(NonInteractiveRequest::class.java, NonInteractiveRequest.instance).build())
        })
        if (interceptor != null) client.addInterceptor(interceptor)
        val request = requestCreator(method, url, defaultHeaders + headers, referer ?: defaultReferer,
            params, defaultCookies + cookies, data, files, json, requestBody, cacheTime, cacheUnit, responseParser)
        return NiceResponse(client.build().newCall(request).await(), responseParser)
    }
}
