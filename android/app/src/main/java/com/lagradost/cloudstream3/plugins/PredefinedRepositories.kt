package com.lagradost.cloudstream3.plugins

import com.lagradost.cloudstream3.CloudStreamApp.Companion.getKey
import com.lagradost.cloudstream3.CloudStreamApp.Companion.setKey
import com.lagradost.cloudstream3.ui.settings.extensions.REPOSITORIES_KEY
import com.lagradost.cloudstream3.ui.settings.extensions.RepositoryData

/**
 * Community extension repositories (CloudStream-compatible) bundled with the app
 * (Settings -> Extensions).
 *
 * Synced from desktop/src/main/catalog.json (itself derived from the public listings at
 * github.com/recloudstream/cs-repos). Third-party sources: Cinelab does NOT host,
 * provide or endorse these repositories, their extensions, or their content. Extensions are
 * installed only on explicit user action. Labels are the repositories' own public paths,
 * derived from the URLs.
 */
data class PredefinedRepository(val name: String, val url: String, val verified: Boolean)

object PredefinedRepositories {
    val ALL: List<PredefinedRepository> = listOf(
        PredefinedRepository("recloudstream/extensions", "https://raw.githubusercontent.com/recloudstream/extensions/master/repo.json", true),
        PredefinedRepository("self-similarity/MegaRepo", "https://raw.githubusercontent.com/self-similarity/MegaRepo/builds/repo.json", false),
        PredefinedRepository("CranberrySoup/AniyomiCompatExtension", "https://raw.githubusercontent.com/CranberrySoup/AniyomiCompatExtension/master/repo.json", false),
        PredefinedRepository("Gian-Fr/ItalianProvider", "https://raw.githubusercontent.com/Gian-Fr/ItalianProvider/builds/repo.json", false),
        PredefinedRepository("CakesTwix/cloudstream-extensions-uk", "https://raw.githubusercontent.com/CakesTwix/cloudstream-extensions-uk/master/repo.json", false),
        PredefinedRepository("techtanic/SkillShare-Repo", "https://raw.githubusercontent.com/techtanic/SkillShare-Repo/builds/repo.json", false),
        PredefinedRepository("SaurabhKaperwan/CSX", "https://raw.githubusercontent.com/SaurabhKaperwan/CSX/builds/CS.json", false),
        PredefinedRepository("ayza/FStream", "https://git.disroot.org/ayza/FStream/raw/branch/main/repo.json", false),
        PredefinedRepository("phisher98/cloudstream-extensions-phisher", "https://raw.githubusercontent.com/phisher98/cloudstream-extensions-phisher/refs/heads/builds/repo.json", false),
        PredefinedRepository("NivinCNC/CNCVerse-Cloud-Stream-Extension", "https://raw.githubusercontent.com/NivinCNC/CNCVerse-Cloud-Stream-Extension/refs/heads/builds/CNC.json", false),
        PredefinedRepository("Luna712/Luna712-CloudStream-Extensions", "https://raw.githubusercontent.com/Luna712/Luna712-CloudStream-Extensions/master/repo.json", false),
        PredefinedRepository("redowan99/Redowan-CloudStream", "https://raw.githubusercontent.com/redowan99/Redowan-CloudStream/master/repo.json", false),
        PredefinedRepository("Abodabodd/re-3arabi", "https://raw.githubusercontent.com/Abodabodd/re-3arabi/refs/heads/main/repo.json", false),
        PredefinedRepository("doGior/doGiorsHadEnough", "https://raw.githubusercontent.com/doGior/doGiorsHadEnough/refs/heads/builds/repo.json", false),
        PredefinedRepository("DieGon7771/ItaliaInStreaming", "https://raw.githubusercontent.com/DieGon7771/ItaliaInStreaming/builds/repo.json", false),
        PredefinedRepository("tearrs/cloudstream-vietnamese", "https://gitlab.com/tearrs/cloudstream-vietnamese/-/raw/main/repo.json", false),
        PredefinedRepository("Bnyro/GermanProviders", "https://raw.githubusercontent.com/Bnyro/GermanProviders/refs/heads/master/repo.json", false),
        PredefinedRepository("TeKuma25/IndoStream", "https://raw.githubusercontent.com/TeKuma25/IndoStream/builds/repo.json", false),
        PredefinedRepository("saimuelbr/saimuelrepo", "https://raw.githubusercontent.com/saimuelbr/saimuelrepo/refs/heads/main/builds/repo.json", false),
        PredefinedRepository("Kraptor123/cs-Karma", "https://raw.githubusercontent.com/Kraptor123/cs-Karma/refs/heads/master/repo.json", false),
        PredefinedRepository("redblacker8/storm-ext", "https://raw.githubusercontent.com/redblacker8/storm-ext/refs/heads/builds/repo.json", false),
        PredefinedRepository("rockhero1234/cinephile", "https://raw.githubusercontent.com/rockhero1234/cinephile/refs/heads/builds/repo.json", false),
        PredefinedRepository("med1245/cartoonyrepo", "https://raw.githubusercontent.com/med1245/cartoonyrepo/builds/repo.json", false),
        PredefinedRepository("Reflex755/ReflexRepo", "https://raw.githubusercontent.com/Reflex755/ReflexRepo/refs/heads/builds/repo.json", false),
        PredefinedRepository("KSHITIJ8473/raghav", "https://raw.githubusercontent.com/KSHITIJ8473/raghav/builds/repo.json", false),
        PredefinedRepository("mouradchaouche/cloudstream-frenchrepo", "https://raw.githubusercontent.com/mouradchaouche/cloudstream-frenchrepo/main/repo.json", false),
        PredefinedRepository("yorik100/Cloudstream", "https://raw.githubusercontent.com/yorik100/Cloudstream/refs/heads/builds/repo.json", false),
        PredefinedRepository("RVRBEAST76/allforu-repo", "https://raw.githubusercontent.com/RVRBEAST76/allforu-repo/builds/repo.json", false),
        PredefinedRepository("errorcode26/Ayu-CloudStream-Games", "https://raw.githubusercontent.com/errorcode26/Ayu-CloudStream-Games/builds/repo.json", false),
        PredefinedRepository("FlummoxGamer/FLUMMOX-Repo", "https://raw.githubusercontent.com/FlummoxGamer/FLUMMOX-Repo/builds/repo.json", false),
        PredefinedRepository("Faisal0786/Desi", "https://raw.githubusercontent.com/Faisal0786/Desi/main/repo.json", false),
        PredefinedRepository("cs.eclipsia.dpdns.org", "https://cs.eclipsia.dpdns.org/repo.json", false),
        PredefinedRepository("aslafy-z/cloudstream-plugins", "https://github.com/aslafy-z/cloudstream-plugins/releases/download/catalog-stable/repo.json", false),
        PredefinedRepository("sagemoon1996/cloudstream-repo", "https://raw.githubusercontent.com/sagemoon1996/cloudstream-repo/builds/repo.json", false),
        PredefinedRepository("dipender98/Indflix", "https://raw.githubusercontent.com/dipender98/Indflix/main/repo.json", false),
        PredefinedRepository("F0Rextasy/bigbullapp-cs", "https://raw.githubusercontent.com/F0Rextasy/bigbullapp-cs/master/repo.json", false),
        PredefinedRepository("Mamun015/mamun015-cloudstream-bdix", "https://raw.githubusercontent.com/Mamun015/mamun015-cloudstream-bdix/master/repo.json", false),
        PredefinedRepository("kotlinsyd/plaviohd", "https://raw.githubusercontent.com/kotlinsyd/plaviohd/builds/repo.json", false),
        PredefinedRepository("sealinwater/north", "https://raw.githubusercontent.com/sealinwater/north/builds/repo.json", false),
        PredefinedRepository("animesfhd/cloudstream-extensions", "https://raw.githubusercontent.com/animesfhd/cloudstream-extensions/main/builds/repo.json", false),
    )
}

private const val SEED_FLAG = "PREDEFINED_REPOSITORY_SEED_V1"

/**
 * Fresh-install seed (once per profile): adds only the verified community repository
 * (recloudstream/extensions) as a regular, removable repository. Existing profiles that
 * already have repositories are left untouched. Everything else stays behind the explicit
 * "Add all community repositories" button in Settings -> Extensions.
 * Extensions are never installed by this — only the repository entry is added.
 */
fun seedVerifiedRepositoryOnce() {
    runCatching {
        if (getKey<Boolean>(SEED_FLAG) == true) return
        if (getKey<Array<RepositoryData>>(REPOSITORIES_KEY) != null) {
            // Existing profile with user-managed repositories — respect that state.
            setKey(SEED_FLAG, true)
            return
        }
        val verified = PredefinedRepositories.ALL.filter { it.verified }
            .map { RepositoryData(name = it.name, url = it.url) }
            .toTypedArray()
        setKey(REPOSITORIES_KEY, verified)
        setKey(SEED_FLAG, true)
    } // never crash startup
}

/**
 * Explicit user action (Settings -> Extensions, overflow menu): add every catalogue
 * repository not already present. Offline — entries are loaded and validated lazily like
 * any repository, the next time the extensions view syncs. Already-present URLs are skipped.
 * Returns the number of repositories added and the catalogue size.
 */
suspend fun addAllPredefinedRepositories(): Pair<Int, Int> {
    val existing = RepositoryManager.getRepositories().map { it.url }.toSet()
    var added = 0
    for (repo in PredefinedRepositories.ALL) {
        if (repo.url in existing) continue
        RepositoryManager.addRepository(RepositoryData(name = repo.name, url = repo.url))
        added += 1
    }
    return added to PredefinedRepositories.ALL.size
}
