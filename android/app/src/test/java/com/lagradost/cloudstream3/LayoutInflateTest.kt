package com.lagradost.cloudstream3

import android.view.LayoutInflater
import android.view.View
import androidx.appcompat.view.ContextThemeWrapper
import com.lagradost.cloudstream3.databinding.FragmentSearchBinding
import org.junit.Assert.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * Inflates the key screens so a missing `layout_*` attribute (the class of bug that
 * crashed Search at startup) fails the unit-test step instead of crashing users.
 * The app theme is applied so `?attr/…` references resolve.
 *
 * The search fragment picks its layout per device class (phone vs TV) but binds
 * both with the same generated `FragmentSearchBinding`, so both layouts must define
 * the full id set — `tv binds phone binding` guards that contract.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = StubApplication::class)
class LayoutInflateTest {

    private fun inflate(layoutRes: Int): View {
        try {
            val context = ContextThemeWrapper(
                RuntimeEnvironment.getApplication(),
                R.style.AppTheme,
            )
            return LayoutInflater.from(context).inflate(layoutRes, null)
        } catch (t: Throwable) {
            // CI can only surface ~380 chars of the failure message via annotations,
            // so pack the most useful frames into the assertion. The conscrypt_jni
            // UnsatisfiedLinkError is thrown outside LayoutInflater (before it sees the
            // layout at all) — find the sandbox frame that loads it.
            val frames = t.stackTrace.take(6).joinToString("|") {
                "${it.className.substringAfter('.').substringAfter('.')}.${it.methodName}:${it.lineNumber}"
            }
            throw AssertionError("${t.javaClass.simpleName}: $frames")
        }
    }

    @Test
    fun `fragment_search inflates`() {
        assertNotNull(inflate(R.layout.fragment_search))
    }

    @Test
    fun `fragment_search_tv inflates`() {
        assertNotNull(inflate(R.layout.fragment_search_tv))
    }

    @Test
    fun `fragment_search_tv satisfies FragmentSearchBinding`() {
        // Bind throws NPE for any id defined in fragment_search.xml that the
        // TV layout does not provide — this is what breaks the leanback search.
        val root = inflate(R.layout.fragment_search_tv)
        FragmentSearchBinding.bind(root)
    }

    @Test
    fun `fragment_search satisfies FragmentSearchBinding`() {
        val root = inflate(R.layout.fragment_search)
        FragmentSearchBinding.bind(root)
    }

    @Test
    fun `fragment_home inflates`() {
        assertNotNull(inflate(R.layout.fragment_home))
    }

    @Test
    fun `home_hero_banner inflates`() {
        assertNotNull(inflate(R.layout.home_hero_banner))
    }

    @Test
    fun `fragment_result inflates`() {
        assertNotNull(inflate(R.layout.fragment_result))
    }
}
