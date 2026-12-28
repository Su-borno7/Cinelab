package com.cinelab.ui.updates

import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test

class AppUpdateCheckerTest {
    @Test fun versionsAreNumericAndStrict() {
        assertTrue(parseVersion("v1.0.60")!! < parseVersion("1.0.61")!!)
        assertTrue(releaseVersion("android-v1.10.0")!! > releaseVersion("v1.9.99")!!)
        listOf("desktop-v1.9.9", "1.2", "v1.0.2-beta", "v1.2.3.4", "v1.02.3", "v999999999999999999999.0.0")
            .forEach { assertNull(releaseVersion(it)) }
        assertNull(releaseVersion("1.2.3"))
    }

    @Test fun selectsNewestStableAndroidAndPrefersApk() {
        val body = """[
          {"tag_name":"desktop-v9.0.0","assets":[]},
          {"tag_name":"android-v8.0.0","prerelease":true,"assets":[]},
          {"tag_name":"v7.0.0","draft":true,"assets":[]},
          {"tag_name":"v1.0.63-rc","assets":[]},
          {"tag_name":"v1.0.61","assets":[]},
          {"tag_name":"android-v1.0.62","body":"Notes","html_url":"https://github.com/Su-borno7/Cinelab/releases/tag/android-v1.0.62","assets":[{"name":"Cinelab.apk","browser_download_url":"https://github.com/Su-borno7/Cinelab/releases/download/a/app.apk"}]}
        ]"""
        val release = (selectLatestUpdate(body, "1.0.60") as UpdateCheckResult.Available).release
        assertEquals(AppVersion(1, 0, 62), release.version)
        assertTrue(release.url.endsWith("app.apk"))
        assertEquals(release.url, release.apkUrl)
        assertEquals("Notes", release.notes)
        assertEquals(UpdateCheckResult.UpToDate, selectLatestUpdate(body, "1.0.62"))
    }

    @Test fun fallbackRejectsUnsafeLinksAndMalformedResponse() {
        val result = selectLatestUpdate("""[{"tag_name":"v2.0.0","html_url":"https://github.com.evil.test/phish","assets":[{"name":"a.apk","browser_download_url":"http://github.com/a.apk"}]}]""", "1.0.0")
        assertEquals(RELEASES_PAGE, (result as UpdateCheckResult.Available).release.url)
        assertEquals(UpdateCheckResult.Failed, selectLatestUpdate("{\"message\":\"rate limited\"}", "1.0.0"))
        assertEquals(UpdateCheckResult.Failed, selectLatestUpdate("[]", "invalid"))
    }

    @Test fun skipsOnlyUntilNewerAndManualOverrides() {
        assertFalse(shouldPromptForUpdate(AppVersion(1, 0, 62), "1.0.62", false))
        assertFalse(shouldPromptForUpdate(AppVersion(1, 0, 61), "1.0.62", false))
        assertTrue(shouldPromptForUpdate(AppVersion(1, 0, 63), "1.0.62", false))
        assertTrue(shouldPromptForUpdate(AppVersion(1, 0, 62), "1.0.62", true))
        assertTrue(shouldPromptForUpdate(AppVersion(1, 0, 62), "bad", false))
    }

    @Test fun networkErrorsAreFailures() = runTest {
        assertEquals(UpdateCheckResult.Failed, AppUpdateChecker { error("offline") }.check("1.0.62"))
    }
}
