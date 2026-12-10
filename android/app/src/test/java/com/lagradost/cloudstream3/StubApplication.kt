package com.lagradost.cloudstream3

import android.app.Application

/**
 * Test-only Application: the real [CloudStreamApp] wires up networking/seeding that
 * pulls in native TLS on some paths, which host-side unit tests cannot load
 * (UnsatisfiedLinkError: conscrypt_jni). UI-less tests only need a bare Context.
 */
class StubApplication : Application()
