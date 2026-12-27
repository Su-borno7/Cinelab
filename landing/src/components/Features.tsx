import {
  ArrowRight,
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
import RepoList from "./RepoList";
import { posters } from "../data/content";

function SectionHeading({
  title,
  sub,
}: {
  title: React.ReactNode;
  sub: string;
}) {
  return (
    <div className="mx-auto max-w-3xl">
      <Reveal>
        <h2 className="font-display text-[2.1rem] font-extrabold leading-[1.06] tracking-tight text-paper sm:text-[2.75rem]">
          {title}
        </h2>
      </Reveal>
      <Reveal delay={90}>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted sm:text-lg">{sub}</p>
      </Reveal>
    </div>
  );
}

export { SectionHeading };

const cardShell =
  "card-glow group h-full overflow-hidden rounded-2xl p-6 sm:p-7";
const iconShell =
  "flex h-11 w-11 items-center justify-center rounded-lg border border-accent-500/40 bg-accent-500/10 text-accent-400 transition-transform duration-500 group-hover:-rotate-3 group-hover:scale-105";
const iconShellSoft =
  "flex h-11 w-11 items-center justify-center rounded-lg border border-white/20 bg-accent-500/10 text-accent-400 transition-transform duration-500 group-hover:-rotate-3 group-hover:scale-105";
const cardTitle = "mt-5 font-display text-xl font-extrabold leading-snug text-paper sm:text-2xl";
const cardBody = "mt-2.5 leading-relaxed text-muted";

export default function Features() {
  return (
    <section id="features" className="relative overflow-x-hidden scroll-mt-28 py-20 sm:py-28" aria-label="Features">
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeading
          title={
            <>
              Built for people who{" "}
              <span className="font-accent font-normal italic text-accent-400">actually watch.</span>
            </>
          }
          sub="Not another locked-down subscription box. Cinelab is a fast, private, endlessly expandable cinema that you own outright."
        />

        <div className="mt-14 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {/* Extensions — large */}
          <Reveal className="min-w-0 md:col-span-2">
            <article className={`${cardShell} flex flex-col`}>
              <div className="flex items-center justify-between">
                <div className={iconShell}>
                  <Puzzle className="h-6 w-6" strokeWidth={1.8} />
                </div>
              </div>
              <h3 className={cardTitle}>
                A universe of sources, one tap away
              </h3>
              <p className={`${cardBody} max-w-md`}>
                Cinelab runs on the community extension ecosystem (CloudStream-compatible). Add a
                community repository and thousands of movies, series and anime flow into one
                organised library — no juggling apps, no browser tabs.
              </p>
              <RepoList />
              <p className="mt-4 text-xs leading-relaxed text-muted/80">
                Third-party community repositories. Cinelab doesn't host, endorse or support
                them — you add them yourself, at your own discretion. The public community index
                lives at{" "}
                <a
                  href="https://github.com/recloudstream/cs-repos"
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-paper underline decoration-line underline-offset-2 transition-colors hover:text-accent-400"
                >
                  github.com/recloudstream/cs-repos
                </a>
                .
              </p>
              <p className="mt-auto flex items-center gap-1.5 pt-5 text-sm font-semibold text-accent-400">
                Thousands of community extensions, growing daily
                <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1" />
              </p>
            </article>
          </Reveal>

          {/* Privacy */}
          <Reveal delay={120}>
            <article className={cardShell}>
              <div className="flex items-center justify-between">
                <div className={iconShellSoft}>
                  <ShieldCheck className="h-6 w-6" strokeWidth={1.8} />
                </div>
              </div>
              <h3 className={cardTitle}>No account. No ads. No trackers.</h3>
              <p className={cardBody}>
                Nothing to sign up for, nothing watching you back. Your library lives on your
                device — full stop.
              </p>
              <div className="mt-6 grid grid-cols-3 gap-2 text-center" aria-hidden="true">
                {[
                  { n: "0", l: "Ads" },
                  { n: "0", l: "Trackers" },
                  { n: "0", l: "Sign-ups" },
                ].map((s) => (
                  <div key={s.l} className="rounded-xl border border-line bg-ink-900 py-3">
                    <p className="font-display text-2xl font-extrabold text-paper">{s.n}</p>
                    <p className="tc mt-0.5 text-[10px] font-medium uppercase text-muted">{s.l}</p>
                  </div>
                ))}
              </div>
            </article>
          </Reveal>

          {/* Continue watching */}
          <Reveal delay={80}>
            <article className={cardShell}>
              <div className="flex items-center justify-between">
                <div className={iconShell}>
                  <Play className="h-6 w-6 fill-current" strokeWidth={1.8} />
                </div>
              </div>
              <h3 className={cardTitle}>Pick up where you left off</h3>
              <p className={cardBody}>
                Progress, bookmarks and your watchlist are remembered on-device — a series
                started on your PC resumes mid-scene on your phone.
              </p>
              <div className="mt-6 space-y-3" aria-hidden="true">
                {[posters[1], posters[7]].map((p, i) => (
                  <div key={p.id} className="flex items-center gap-3">
                    <img src={p.img} alt="" className="h-11 w-8 rounded-md border border-line object-cover" loading="lazy" />
                    <div className="min-w-0 flex-1">
                      <div className="flex justify-between gap-2 text-[11px]">
                        <span className="truncate font-semibold text-paper">{p.title}</span>
                        <span className="tc text-muted">{i === 0 ? "68%" : "41%"}</span>
                      </div>
                      <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/8">
                        <div
                          className="h-full rounded-full bg-accent-500 transition-all duration-1000"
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
            <article className={cardShell}>
              <div className="flex items-center justify-between">
                <div className={iconShellSoft}>
                  <Layers className="h-6 w-6" strokeWidth={1.8} />
                </div>
              </div>
              <h3 className={cardTitle}>
                Cinema-grade quality, in your language
              </h3>
              <p className={`${cardBody} max-w-md`}>
                Stream in crisp 4K HDR where sources allow, download for offline journeys, and
                follow every word with subtitles in 30+ languages.
              </p>
              <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3" aria-hidden="true">
                <div className="flex items-center gap-3 rounded-xl border border-line bg-ink-900 px-4 py-3.5">
                  <Gauge className="h-5 w-5 shrink-0 text-accent-400" strokeWidth={1.8} />
                  <div>
                    <p className="text-sm font-semibold text-paper">4K HDR</p>
                    <p className="text-[11px] text-muted">Adaptive quality</p>
                  </div>
                </div>
                <div className="flex items-center gap-3 rounded-xl border border-line bg-ink-900 px-4 py-3.5">
                  <Captions className="h-5 w-5 shrink-0 text-accent-400" strokeWidth={1.8} />
                  <div>
                    <p className="text-sm font-semibold text-paper">30+ languages</p>
                    <p className="text-[11px] text-muted">বাংলা · हिन्दी · English</p>
                  </div>
                </div>
                <div className="flex items-center gap-3 rounded-xl border border-line bg-ink-900 px-4 py-3.5">
                  <Download className="h-5 w-5 shrink-0 text-accent-400" strokeWidth={1.8} />
                  <div>
                    <p className="text-sm font-semibold text-paper">Offline mode</p>
                    <p className="text-[11px] text-muted">Watch anywhere</p>
                  </div>
                </div>
              </div>
            </article>
          </Reveal>

          {/* Devices — wide */}
          <Reveal delay={100} className="md:col-span-2 lg:col-span-3">
            <article className="card-glow group relative h-full overflow-hidden rounded-2xl p-6 sm:p-7">
              <div className="flex flex-col items-start gap-6 sm:flex-row sm:items-center">
                <div className={`${iconShell} shrink-0`}>
                  <MonitorSmartphone className="h-6 w-6" strokeWidth={1.8} />
                </div>
                <div className="flex-1">
                  <div className="flex items-baseline justify-between gap-4">
                    <h3 className="font-display text-xl font-extrabold leading-snug text-paper sm:text-2xl">
                      Every screen you own
                    </h3>
                  </div>
                  <p className="mt-1.5 max-w-xl leading-relaxed text-muted">
                    Pocket, desk or living room — one app, at home on Windows &amp; Linux today (Android for
                    phones &amp; TV is in development, arriving soon). Installs in under a minute
                    and weighs ~72&nbsp;MB.
                  </p>
                </div>
                <a
                  href="#download"
                  className="inline-flex shrink-0 items-center gap-2 rounded-full bg-paper px-6 py-3 text-sm font-semibold text-ink-950 transition-all duration-300 hover:bg-neutral-200 active:scale-[0.98]"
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
