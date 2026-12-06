import {
  ArrowUpRight,
  Captions,
  Download,
  Gauge,
  Layers,
  MonitorSmartphone,
  Play,
  Puzzle,
  ShieldCheck,
} from "lucide-react";
import { Reveal } from "../hooks/useReveal";
import { posters } from "../data/content";

function SectionHeading({
  eyebrow,
  title,
  sub,
}: {
  eyebrow: string;
  title: React.ReactNode;
  sub: string;
}) {
  return (
    <div className="mx-auto max-w-2xl text-center">
      <Reveal>
        <p className="text-xs font-semibold uppercase tracking-[0.28em] text-[#ff6b6b]/90">{eyebrow}</p>
      </Reveal>
      <Reveal delay={100}>
        <h2 className="mt-4 font-display text-3xl font-bold tracking-tight text-white sm:text-[2.6rem] sm:leading-[1.12]">
          {title}
        </h2>
      </Reveal>
      <Reveal delay={200}>
        <p className="mt-4 text-base leading-relaxed text-zinc-400 sm:text-lg">{sub}</p>
      </Reveal>
    </div>
  );
}

export { SectionHeading };

const repoLinks = [
  {
    name: "CloudStream (official)",
    url: "https://raw.githubusercontent.com/recloudstream/extensions/master/repo.json",
  },
  {
    name: "Redowan's BDIX",
    url: "https://raw.githubusercontent.com/redowan99/Redowan-CloudStream/master/repo.json",
  },
  {
    name: "Phisher Repo",
    url: "https://raw.githubusercontent.com/phisher98/cloudstream-extensions-phisher/refs/heads/builds/repo.json",
  },
  {
    name: "CNCVerse",
    url: "https://raw.githubusercontent.com/NivinCNC/CNCVerse-Cloud-Stream-Extension/refs/heads/builds/CNC.json",
  },
];

export default function Features() {
  return (
    <section id="features" className="relative scroll-mt-28 py-20 sm:py-28" aria-label="Features">
      <div
        className="pointer-events-none absolute left-1/2 top-0 h-[400px] w-[700px] -translate-x-1/2 rounded-full bg-[#E50914]/10 blur-[140px]"
        aria-hidden="true"
      />
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeading
          eyebrow="Why Cinelab"
          title={
            <>
              Built for people who{" "}
              <span className="font-accent font-normal italic text-gradient">actually watch</span>
            </>
          }
          sub="Not another locked-down subscription box. Cinelab is a fast, private, endlessly expandable cinema that you truly own."
        />

        <div className="mt-14 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {/* Extensions — large */}
          <Reveal className="md:col-span-2">
            <article className="card-glow group h-full overflow-hidden rounded-[1.75rem] border border-white/8 bg-white/[0.03] p-7 sm:p-8">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-[#E50914] to-[#E50914] shadow-lg shadow-[#E50914]/30 transition-transform duration-500 group-hover:-rotate-6 group-hover:scale-110">
                <Puzzle className="h-6 w-6 text-white" />
              </div>
              <h3 className="mt-5 font-display text-xl font-bold text-white sm:text-2xl">
                A universe of sources, one tap away
              </h3>
              <p className="mt-2.5 max-w-md leading-relaxed text-zinc-400">
                Cinelab is powered by the CloudStream extension ecosystem. Add a community
                repository and thousands of movies, series and anime flow into one beautiful
                library — no juggling apps, no browser tabs.
              </p>
              <ul className="mt-6 space-y-2.5 text-left">
                {repoLinks.map((repo) => (
                  <li key={repo.url}>
                    <a
                      href={repo.url}
                      target="_blank"
                      rel="noreferrer"
                      className="group/repo block rounded-2xl border border-white/8 bg-white/[0.04] px-4 py-3 transition-colors duration-300 hover:border-[#E50914]/40 hover:bg-[#E50914]/5"
                    >
                      <span className="block text-sm font-semibold text-zinc-100 transition-colors group-hover/repo:text-white">
                        {repo.name}
                      </span>
                      <span className="mt-0.5 block break-all text-[11px] leading-snug text-zinc-500 transition-colors group-hover/repo:text-zinc-400">
                        {repo.url.replace(/^https?:\/\//, "")}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
              <p className="mt-4 text-xs leading-relaxed text-zinc-500">
                Third-party community repositories. Cinelab doesn't host, endorse or support
                them — you add them yourself, at your own discretion. The public community index
                lives at{" "}
                <a
                  href="https://github.com/recloudstream/cs-repos"
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-zinc-300 underline underline-offset-2 transition-colors hover:text-white"
                >
                  github.com/recloudstream/cs-repos
                </a>
                .
              </p>
              <p className="mt-5 flex items-center gap-1.5 text-sm font-semibold text-[#ff6b6b]">
                Thousands of extensions, and growing
                <ArrowUpRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </p>
            </article>
          </Reveal>

          {/* Privacy */}
          <Reveal delay={120}>
            <article className="card-glow group h-full rounded-[1.75rem] border border-white/8 bg-white/[0.03] p-7 sm:p-8">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-400 to-teal-600 shadow-lg shadow-emerald-500/25 transition-transform duration-500 group-hover:-rotate-6 group-hover:scale-110">
                <ShieldCheck className="h-6 w-6 text-white" />
              </div>
              <h3 className="mt-5 font-display text-xl font-bold text-white">No account. No ads. No trackers.</h3>
              <p className="mt-2.5 leading-relaxed text-zinc-400">
                Nothing to sign up for, nothing watching you back. Your library lives on your
                device — full stop.
              </p>
              <div className="mt-6 grid grid-cols-3 gap-2 text-center" aria-hidden="true">
                {[
                  { n: "0", l: "Ads" },
                  { n: "0", l: "Trackers" },
                  { n: "0", l: "Sign-ups" },
                ].map((s) => (
                  <div key={s.l} className="rounded-2xl border border-white/5 bg-white/[0.03] py-3">
                    <p className="font-display text-2xl font-bold text-white">{s.n}</p>
                    <p className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">{s.l}</p>
                  </div>
                ))}
              </div>
            </article>
          </Reveal>

          {/* Continue watching */}
          <Reveal delay={80}>
            <article className="card-glow group h-full rounded-[1.75rem] border border-white/8 bg-white/[0.03] p-7 sm:p-8">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-[#E50914] to-[#E50914] shadow-lg shadow-[#E50914]/25 transition-transform duration-500 group-hover:-rotate-6 group-hover:scale-110">
                <Play className="h-6 w-6 fill-white text-white" />
              </div>
              <h3 className="mt-5 font-display text-xl font-bold text-white">Pick up where you left off</h3>
              <p className="mt-2.5 leading-relaxed text-zinc-400">
                Progress, bookmarks and your watchlist are remembered on-device, so a series
                started on your PC resumes mid-scene on your phone.
              </p>
              <div className="mt-6 space-y-3" aria-hidden="true">
                {[posters[1], posters[7]].map((p, i) => (
                  <div key={p.id} className="flex items-center gap-3">
                    <img src={p.img} alt="" className="h-10 w-8 rounded-md object-cover" loading="lazy" />
                    <div className="flex-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="font-semibold text-zinc-200">{p.title}</span>
                        <span className="text-zinc-500">{i === 0 ? "68%" : "41%"}</span>
                      </div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/8">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#E50914] to-[#E50914] transition-all duration-1000"
                          style={{ width: i === 0 ? "68%" : "41%" }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </article>
          </Reveal>

          {/* Quality + subtitles + offline — large */}
          <Reveal delay={160} className="md:col-span-2">
            <article className="card-glow group h-full rounded-[1.75rem] border border-white/8 bg-white/[0.03] p-7 sm:p-8">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 to-[#E50914] shadow-lg shadow-[#E50914]/25 transition-transform duration-500 group-hover:-rotate-6 group-hover:scale-110">
                <Layers className="h-6 w-6 text-white" />
              </div>
              <h3 className="mt-5 font-display text-xl font-bold text-white sm:text-2xl">
                Cinema-grade quality, in your language
              </h3>
              <p className="mt-2.5 max-w-md leading-relaxed text-zinc-400">
                Stream in crisp 4K HDR where sources allow, download for offline journeys, and
                follow every word with subtitles in 30+ languages.
              </p>
              <div className="mt-6 grid gap-3 sm:grid-cols-3" aria-hidden="true">
                <div className="flex items-center gap-3 rounded-2xl border border-white/5 bg-white/[0.03] px-4 py-3.5">
                  <Gauge className="h-5 w-5 shrink-0 text-amber-300" />
                  <div>
                    <p className="text-sm font-semibold text-white">4K HDR</p>
                    <p className="text-[11px] text-zinc-500">Adaptive quality</p>
                  </div>
                </div>
                <div className="flex items-center gap-3 rounded-2xl border border-white/5 bg-white/[0.03] px-4 py-3.5">
                  <Captions className="h-5 w-5 shrink-0 text-amber-300" />
                  <div>
                    <p className="text-sm font-semibold text-white">30+ languages</p>
                    <p className="text-[11px] text-zinc-500">বাংলা · हिन्दी · English</p>
                  </div>
                </div>
                <div className="flex items-center gap-3 rounded-2xl border border-white/5 bg-white/[0.03] px-4 py-3.5">
                  <Download className="h-5 w-5 shrink-0 text-amber-300" />
                  <div>
                    <p className="text-sm font-semibold text-white">Offline mode</p>
                    <p className="text-[11px] text-zinc-500">Watch anywhere</p>
                  </div>
                </div>
              </div>
            </article>
          </Reveal>

          {/* Devices — wide */}
          <Reveal delay={100} className="md:col-span-2 lg:col-span-3">
            <article className="card-glow group relative h-full overflow-hidden rounded-[1.75rem] border border-white/8 bg-gradient-to-r from-[#E50914]/15 via-white/[0.03] to-[#E50914]/10 p-7 sm:p-8">
              <div className="flex flex-col items-start gap-6 sm:flex-row sm:items-center">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#E50914] to-[#E50914] shadow-lg shadow-[#E50914]/30 transition-transform duration-500 group-hover:-rotate-6 group-hover:scale-110">
                  <MonitorSmartphone className="h-6 w-6 text-white" />
                </div>
                <div className="flex-1">
                  <h3 className="font-display text-xl font-bold text-white sm:text-2xl">
                    Every screen you own
                  </h3>
                  <p className="mt-1.5 max-w-xl leading-relaxed text-zinc-400">
                    Pocket, desk or living room — one app, natively at home on Android, Windows
                    and Linux. Installs in under a minute and weighs less than a single photo
                    album at just ~72&nbsp;MB.
                  </p>
                </div>
                <a
                  href="#download"
                  className="btn-sheen inline-flex shrink-0 items-center gap-2 rounded-full bg-white px-6 py-3 text-sm font-semibold text-ink-950 shadow-xl transition-all duration-300 hover:scale-[1.03] active:scale-[0.98]"
                >
                  <Download className="h-4 w-4" /> Get the app
                </a>
              </div>
            </article>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
