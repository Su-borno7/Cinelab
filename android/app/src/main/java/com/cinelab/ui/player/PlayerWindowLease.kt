package com.cinelab.ui.player

/** Shares the original window state across overlapping player destinations. Main thread only. */
internal class PlayerWindowLease<T : Any> {
    private var users = 0
    private var original: T? = null

    fun acquire(capture: () -> T): T {
        if (users == 0) original = capture()
        users++
        return checkNotNull(original)
    }

    fun update(value: T) { if (users > 0) original = value }

    fun release(): T? {
        check(users > 0)
        users--
        if (users != 0) return null
        return original.also { original = null }
    }
}

internal data class PlayerWindowSnapshot(
    val orientation: Int,
    val cutout: Int?,
    val systemUi: Int,
    val status: Boolean?,
    val navigation: Boolean?,
    val caption: Boolean?,
    val behavior: Int?,
    val captured: Boolean,
)
