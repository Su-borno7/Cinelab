package com.lagradost.cloudstream3.utils

/**
 * Very small Banglish (romanized Bengali) → Bangla-script transliterator.
 *
 * This is NOT a universal transliteration engine — it covers the most common
 * Bangladeshi title/search vocabulary: genres, formats, locations and frequent
 * title words. Words it does not know pass through unchanged, and callers must
 * treat the result as a *hint* (an extra suggestion), never as a rewrite of the
 * user's query.
 */
object BanglishTransliterator {

    /** Prefix shown on suggestion rows that come from transliteration. */
    const val BANGLISH_PREFIX = "🔤 "

    // Exact-match lookups per whitespace-separated token (insertion order is not
    // load-bearing); each key is looked up as-is.
    private val TOKEN_MAP = linkedMapOf(
        // genres / formats
        "natok" to "নাটক",
        "natoker" to "নাটকের",
        "natokkhetro" to "নাট্যক্ষেত্র",
        "chobi" to "ছবি",
        "chobir" to "ছবির",
        "cinema" to "সিনেমা",
        "cinemar" to "সিনেমার",
        "movie" to "মুভি",
        "serial" to "সিরিয়াল",
        "telefilm" to "টেলিফিল্ম",
        "pala" to "পালা",
        "drama" to "ড্রামা",
        "nattyo" to "নাট্য",
        "natter" to "নাট্য",
        "gan" to "গান",
        "gaan" to "গান",
        "album" to "অ্যালবাম",
        "sohor" to "শহর",
        "khela" to "খেলা",
        "kobita" to "কবিতা",
        "kobir" to "কবি",
        "dola" to "দোলা",
        "durnibar" to "দুর্নিবার",
        "kobigon" to "কবিগান",
        "palagan" to "পালাগান",
        "nattya" to "নাট্য",
        "natyaguru" to "নাট্যগুরু",
        "prem" to "প্রেম",
        "premio" to "প্রেমিও",
        "bhalobasha" to "ভালোবাসা",
        "bondhu" to "বন্ধু",
        "bondhuk" to "বন্ধুক",
        "rohoshyo" to "রহস্য",
        "rohoshya" to "রহস্য",
        "rahasya" to "রহস্য",
        "romantic" to "রোমান্টিক",
        "comedy" to "কমেডি",
        "horror" to "হরর",
        "thriller" to "থ্রিলার",
        "action" to "অ্যাকশন",
        "patriotic" to "দেশপ্রেমমূলক",
        "istoric" to "ঐতিহাসিক",
        "itihas" to "ইতিহাস",
        "ithehaas" to "ইতিহাস",
        "sangeet" to "সংগীত",
        "projapoti" to "প্রজাপতি",
        // languages / regions
        "bangla" to "বাংলা",
        "bangladeshi" to "বাংলাদেশী",
        "bangladesh" to "বাংলাদেশ",
        "dhaka" to "ঢাকা",
        "chittagong" to "চট্টগ্রাম",
        "sylhet" to "সিলেট",
        "khulna" to "খুলনা",
        "rajshahi" to "রাজশাহী",
        "barisal" to "বরিশাল",
        "rangpur" to "রংপুর",
        "mymensingh" to "ময়মনসিংহ",
        "bogra" to "বগুড়া",
        "comilla" to "কুমিল্লা",
        "narayanganj" to "নারায়ণগঞ্জ",
        "gazipur" to "গাজীপুর",
        // common title words / names
        "amar" to "আমার",
        "tomar" to "তোমার",
        "bondhuta" to "বন্ধুতা",
        "meye" to "মেয়ে",
        "chele" to "ছেলে",
        "baba" to "বাবা",
        "ma" to "মা",
        "smritir" to "স্মৃতির",
        "shopno" to "স্বপ্ন",
        "shopner" to "স্বপ্নের",
        "akash" to "আকাশ",
        "megh" to "মেঘ",
        "mati" to "মাটি",
        "agun" to "আগুন",
        "jol" to "জল",
        "gach" to "গাছ",
        "polli" to "পল্লী",
        "desh" to "দেশ",
        "shomoy" to "সময়",
        "somoy" to "সময়",
        "valo" to "ভালো",
        "manush" to "মানুষ",
        "jibon" to "জীবন",
        "jiboner" to "জীবনের",
        "biye" to "বিয়ে",
        "shotru" to "শত্রু",
        "porichiti" to "পরিচিতি",
        "sriti" to "স্মৃতি",
        "smriti" to "স্মৃতি",
        "kalo" to "কালো",
        "sada" to "সাদা",
        "lal" to "লাল",
        "nil" to "নীল",
        "sundor" to "সুন্দর",
        "sundoro" to "সুন্দর",
        "ek" to "এক",
        "ekta" to "একটা",
        "dosh" to "দশ",
        "shoto" to "শত",
        "shoja" to "সজা",
        "shojo" to "সাজা",
        "protiyo" to "প্রতিযোগী",
        "bongobondhu" to "বঙ্গবন্ধু",
        "deshi" to "দেশি",
        "bideshi" to "বিদেশি",
        "nijer" to "নিজের",
        "karon" to "কারণ",
        "chhinno" to "ছিন্ন",
        "chhinner" to "ছিন্নের",
        "proyojon" to "প্রয়োজন",
        "proyojoniyo" to "প্রয়োজনীয়",
        "torun" to "তরুণ",
        "toruni" to "তরুণী",
        "meyeke" to "মেয়েকে",
        "jale" to "জালে",
        "sadhinota" to "স্বাধীনতা",
        "muktijodhdha" to "মুক্তিযোদ্ধা",
        "troya" to "ত্রয়",
        "lathi" to "লাঠি",
    )

    // Exact romanizations that are also common English / Hindi words. They may
    // contribute to a multi-token majority, but must never trigger a suggestion
    // on their own ("ma" is the English word, not মা, on its own).
    private val COMMON_SHORT_TOKENS = setOf("ma", "ek", "gan", "nil", "lal")


    /**
     * Transliterates a free-text [query] into Bangla script where known.
     * Unknown words pass through unchanged; returns null when nothing matched,
     * so callers can skip offering a Bangla variant for pure-Latin input that
     * shares no words with Bengali vocabulary.
     */
    fun transliterate(query: String): String? {
        val normalized = query.trim().lowercase()
        if (normalized.isBlank()) return null
        // If the query already contains Bangla (or any non-ASCII letter) it is
        // either Bangla already, or a mixed title we can't safely rewrite.
        if (normalized.any { it.code >= 0x0900 && it.code <= 0x0DFF }) return null

        var matched = 0
        var considered = 0
        val out = StringBuilder()
        val tokens = normalized.split(Regex("\\s+")).filter { it.isNotEmpty() }
        for ((i, token) in tokens.withIndex()) {
            // Pure numbers are neutral: they count toward neither matched nor considered
            if (token.all { it.isDigit() }) {
                out.append(token)
                if (i != tokens.lastIndex) out.append(' ')
                continue
            }
            considered += 1
            val mapped = TOKEN_MAP[token]
            if (mapped != null) {
                matched += 1
                out.append(mapped)
            } else {
                out.append(token)
            }
            if (i != tokens.lastIndex) out.append(' ')
        }
        if (matched == 0) return null
        // Only offer the Bangla variant when it covers most of what the user typed;
        // a query like "ek tha tiger" (1 of 3 tokens) must not become "এক tha tiger".
        // A single-token query needs that token to map exactly — and a short token
        // that is also a common English/Hindi word never triggers on its own.
        val accepted = if (considered == 1) {
            matched == 1 && tokens.none { it in COMMON_SHORT_TOKENS }
        } else {
            matched * 2 > considered
        }
        if (!accepted) return null
        return out.toString()
    }

    /** True when [query] contains at least one token we can transliterate. */
    fun canTransliterate(query: String): Boolean = transliterate(query) != null

    /** Suggestion prefix used by the search suggestion adapter. */
    fun suggestionLabel(transliterated: String): String = BANGLISH_PREFIX + transliterated

    /** Strips the marker prefix if present. */
    fun unwrap(suggestion: String): String =
        if (suggestion.startsWith(BANGLISH_PREFIX)) suggestion.removePrefix(BANGLISH_PREFIX) else suggestion
}
