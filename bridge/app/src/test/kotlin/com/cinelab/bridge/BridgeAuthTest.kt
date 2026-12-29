package com.cinelab.bridge

import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class BridgeAuthTest {

    @Test
    fun `missing session token fails closed — every request refused`() {
        assertFalse(BridgeAuth.isAuthorized(null, null, ""))
        assertFalse(BridgeAuth.isAuthorized(null, "anything", ""))
        // even a header that would match an empty string must not get in
        assertFalse(BridgeAuth.isAuthorized(null, "", ""))
    }

    @Test
    fun `empty header is not enough — the real token is required`() {
        assertFalse(BridgeAuth.isAuthorized(null, "", "secret-token"))
        assertFalse(BridgeAuth.isAuthorized(null, null, "secret-token"))
        assertFalse(BridgeAuth.isAuthorized(null, "wrong", "secret-token"))
    }

    @Test
    fun `the exact token authorizes`() {
        assertTrue(BridgeAuth.isAuthorized(null, "secret-token", "secret-token"))
    }

    @Test
    fun `an Origin header is always refused, even with a valid token`() {
        // browsers attach Origin; the desktop app does not
        assertFalse(BridgeAuth.isAuthorized("https://evil.example.com", "secret-token", "secret-token"))
        assertFalse(BridgeAuth.isAuthorized("file:///x", "secret-token", "secret-token"))
    }
}
