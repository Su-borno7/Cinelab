package com.cinelab.bridge

import java.security.MessageDigest

/**
 * Access gate for the bridge's loopback HTTP API.
 *
 * The bridge can load arbitrary plugin DLLs/JARs via /reload, so it must never
 * answer a request it cannot authenticate. Fail CLOSED: a missing/empty
 * session token means the desktop app failed to hand one over — every request
 * is refused, not just the ones that forgot a header. Requests carrying an
 * Origin header are always refused, since browsers attach one and the desktop
 * app does not.
 */
object BridgeAuth {
    /** True only when the caller is the desktop app (no Origin, correct token, non-empty configured token). */
    fun isAuthorized(requestOrigin: String?, tokenHeader: String?, sessionToken: String): Boolean {
        if (requestOrigin != null) return false
        if (sessionToken.isEmpty()) return false
        val expected = sessionToken.toByteArray(Charsets.UTF_8)
        val actual = tokenHeader?.toByteArray(Charsets.UTF_8) ?: return false
        // Constant-time comparison — the token is a credential, not a public constant.
        return MessageDigest.isEqual(actual, expected)
    }
}
