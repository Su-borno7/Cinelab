package com.cinelab.ui.components

/** Distinguish duplicate provider IDs without exposing URLs in Compose keys. */
data class KeyedItem<T>(val key: String, val value: T)

fun <T> stableOccurrenceKeys(items: List<T>, identity: (T) -> String): List<KeyedItem<T>> {
    val occurrences = mutableMapOf<Int, Int>()
    return items.map { value ->
        val hash = identity(value).hashCode()
        val occurrence = occurrences.getOrDefault(hash, 0)
        occurrences[hash] = occurrence + 1
        KeyedItem("$hash:$occurrence", value)
    }
}
