// Community extension repositories (CloudStream-compatible).
// Synced from desktop/src/main/catalog.json (the desktop app's built-in catalogue,
// itself derived from public listings at github.com/recloudstream/cs-repos).
// Third-party sources — Cinelab does not host, provide or endorse them.
// Labels are the repositories' own public paths, taken from the URLs.
export interface RepoLink {
  name: string;
  url: string;
  verified: boolean;
}

export const repoLinks: RepoLink[] = [
  { name: "recloudstream/extensions", url: "https://raw.githubusercontent.com/recloudstream/extensions/master/repo.json", verified: true },
  { name: "self-similarity/MegaRepo", url: "https://raw.githubusercontent.com/self-similarity/MegaRepo/builds/repo.json", verified: false },
  { name: "CranberrySoup/AniyomiCompatExtension", url: "https://raw.githubusercontent.com/CranberrySoup/AniyomiCompatExtension/master/repo.json", verified: false },
  { name: "Gian-Fr/ItalianProvider", url: "https://raw.githubusercontent.com/Gian-Fr/ItalianProvider/builds/repo.json", verified: false },
  { name: "CakesTwix/cloudstream-extensions-uk", url: "https://raw.githubusercontent.com/CakesTwix/cloudstream-extensions-uk/master/repo.json", verified: false },
  { name: "techtanic/SkillShare-Repo", url: "https://raw.githubusercontent.com/techtanic/SkillShare-Repo/builds/repo.json", verified: false },
  { name: "SaurabhKaperwan/CSX", url: "https://raw.githubusercontent.com/SaurabhKaperwan/CSX/builds/CS.json", verified: false },
  { name: "ayza/FStream", url: "https://git.disroot.org/ayza/FStream/raw/branch/main/repo.json", verified: false },
  { name: "phisher98/cloudstream-extensions-phisher", url: "https://raw.githubusercontent.com/phisher98/cloudstream-extensions-phisher/refs/heads/builds/repo.json", verified: false },
  { name: "NivinCNC/CNCVerse-Cloud-Stream-Extension", url: "https://raw.githubusercontent.com/NivinCNC/CNCVerse-Cloud-Stream-Extension/refs/heads/builds/CNC.json", verified: false },
  { name: "Luna712/Luna712-CloudStream-Extensions", url: "https://raw.githubusercontent.com/Luna712/Luna712-CloudStream-Extensions/master/repo.json", verified: false },
  { name: "redowan99/Redowan-CloudStream", url: "https://raw.githubusercontent.com/redowan99/Redowan-CloudStream/master/repo.json", verified: false },
  { name: "Abodabodd/re-3arabi", url: "https://raw.githubusercontent.com/Abodabodd/re-3arabi/refs/heads/main/repo.json", verified: false },
  { name: "doGior/doGiorsHadEnough", url: "https://raw.githubusercontent.com/doGior/doGiorsHadEnough/refs/heads/builds/repo.json", verified: false },
  { name: "DieGon7771/ItaliaInStreaming", url: "https://raw.githubusercontent.com/DieGon7771/ItaliaInStreaming/builds/repo.json", verified: false },
  { name: "tearrs/cloudstream-vietnamese", url: "https://gitlab.com/tearrs/cloudstream-vietnamese/-/raw/main/repo.json", verified: false },
  { name: "Bnyro/GermanProviders", url: "https://raw.githubusercontent.com/Bnyro/GermanProviders/refs/heads/master/repo.json", verified: false },
  { name: "TeKuma25/IndoStream", url: "https://raw.githubusercontent.com/TeKuma25/IndoStream/builds/repo.json", verified: false },
  { name: "saimuelbr/saimuelrepo", url: "https://raw.githubusercontent.com/saimuelbr/saimuelrepo/refs/heads/main/builds/repo.json", verified: false },
  { name: "Kraptor123/cs-Karma", url: "https://raw.githubusercontent.com/Kraptor123/cs-Karma/refs/heads/master/repo.json", verified: false },
  { name: "redblacker8/storm-ext", url: "https://raw.githubusercontent.com/redblacker8/storm-ext/refs/heads/builds/repo.json", verified: false },
  { name: "rockhero1234/cinephile", url: "https://raw.githubusercontent.com/rockhero1234/cinephile/refs/heads/builds/repo.json", verified: false },
  { name: "med1245/cartoonyrepo", url: "https://raw.githubusercontent.com/med1245/cartoonyrepo/builds/repo.json", verified: false },
  { name: "Reflex755/ReflexRepo", url: "https://raw.githubusercontent.com/Reflex755/ReflexRepo/refs/heads/builds/repo.json", verified: false },
  { name: "KSHITIJ8473/raghav", url: "https://raw.githubusercontent.com/KSHITIJ8473/raghav/builds/repo.json", verified: false },
  { name: "mouradchaouche/cloudstream-frenchrepo", url: "https://raw.githubusercontent.com/mouradchaouche/cloudstream-frenchrepo/main/repo.json", verified: false },
  { name: "yorik100/Cloudstream", url: "https://raw.githubusercontent.com/yorik100/Cloudstream/refs/heads/builds/repo.json", verified: false },
  { name: "RVRBEAST76/allforu-repo", url: "https://raw.githubusercontent.com/RVRBEAST76/allforu-repo/builds/repo.json", verified: false },
  { name: "errorcode26/Ayu-CloudStream-Games", url: "https://raw.githubusercontent.com/errorcode26/Ayu-CloudStream-Games/builds/repo.json", verified: false },
  { name: "FlummoxGamer/FLUMMOX-Repo", url: "https://raw.githubusercontent.com/FlummoxGamer/FLUMMOX-Repo/builds/repo.json", verified: false },
  { name: "Faisal0786/Desi", url: "https://raw.githubusercontent.com/Faisal0786/Desi/main/repo.json", verified: false },
  { name: "cs.eclipsia.dpdns.org", url: "https://cs.eclipsia.dpdns.org/repo.json", verified: false },
  { name: "aslafy-z/cloudstream-plugins", url: "https://github.com/aslafy-z/cloudstream-plugins/releases/download/catalog-stable/repo.json", verified: false },
  { name: "sagemoon1996/cloudstream-repo", url: "https://raw.githubusercontent.com/sagemoon1996/cloudstream-repo/builds/repo.json", verified: false },
  { name: "dipender98/Indflix", url: "https://raw.githubusercontent.com/dipender98/Indflix/main/repo.json", verified: false },
  { name: "F0Rextasy/bigbullapp-cs", url: "https://raw.githubusercontent.com/F0Rextasy/bigbullapp-cs/master/repo.json", verified: false },
  { name: "Mamun015/mamun015-cloudstream-bdix", url: "https://raw.githubusercontent.com/Mamun015/mamun015-cloudstream-bdix/master/repo.json", verified: false },
  { name: "kotlinsyd/plaviohd", url: "https://raw.githubusercontent.com/kotlinsyd/plaviohd/builds/repo.json", verified: false },
  { name: "sealinwater/north", url: "https://raw.githubusercontent.com/sealinwater/north/builds/repo.json", verified: false },
  { name: "animesfhd/cloudstream-extensions", url: "https://raw.githubusercontent.com/animesfhd/cloudstream-extensions/main/builds/repo.json", verified: false },
];
