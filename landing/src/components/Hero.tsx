import { useRef } from "react";
import {
  Bookmark,
  Check,
  Code2,
  Download,
  Home,
  Play,
  Search,
  User,
} from "lucide-react";
import { Reveal, CountUp } from "../hooks/useReveal";
import { posters, stats } from "../data/content";

const featured = posters[0];
const byId = (id: string) => posters.find((p) => p.id === id)!;
const continueWatching = [
  { poster: byId("breaking-bad"), progress: 78, label: "S5 · E14 “Ozymandias”" },
  { poster: byId("demon-slayer"), progress: 42, label: "Entertainment District Arc" },
];
const sheet = [
  "oppenheimer", "breaking-bad", "stranger-things", "one-piece",
  "gladiator-ii", "wednesday", "demon-slayer", "sinners",
  "jujutsu-kaisen", "pathaan", "kgf-chapter-2", "f1",
].map(byId);

export function PhoneMockup() {
  return (
    <div className="relative mx-auto w-[290px] sm:w-[320px]">
      {/* device frame */}
      <div className="relative overflow-hidden rounded-[2.9rem] border border-line bg-ink-900 shadow-[0_60px_120px_-40px_rgba(0,0,0,0.9)] ring-1 ring-black/60">
        {/* notch */}
        <div className="absolute left-1/2 top-2.5 z-20 h-5 w-24 -translate-x-1/2 rounded-full bg-black/90" aria-hidden="true" />
        <div className="relative px-4 pb-5 pt-10">
          {/* app header */}
          <div className="flex items-center justify-between">
            <div>
              <p className="tc text-[9px] font-medium uppercase text-muted">Good evening</p>
              <p className="font-display text-[15px] font-semibold text-paper">What’s on tonight?</p>
            </div>
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-accent-500 text-[11px] font-bold text-white">
              A
            </span>
          </div>

          {/* search */}
          <div className="mt-3.5 flex items-center gap-2 rounded-full border border-line bg-ink-800 px-3.5 py-2 text-[11px] text-muted">
            <Search className="h-3.5 w-3.5" />
            Movies, series, anime…
          </div>

          {/* featured title */}
          <div className="group relative mt-4 overflow-hidden rounded-2xl">
            <img
              src={featured.img}
              alt={`${featured.title} key art`}
              className="aspect-[16/10] w-full object-cover transition-transform duration-700 group-hover:scale-105"
              loading="eager"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/10 to-transparent" />
            <span className="tc absolute left-3 top-3 rounded-sm border border-white/20 bg-black/60 px-2 py-0.5 text-[9px] font-semibold uppercase text-paper">
              {featured.quality}
            </span>
            <div className="absolute inset-x-3 bottom-3 flex items-end justify-between gap-2">
              <div>
                <p className="font-display text-[15px] font-semibold leading-tight text-paper">{featured.title}</p>
                <p className="tc mt-0.5 text-[9px] text-muted">
                  {featured.year} · {featured.genre} · {featured.rating.toFixed(1)} / 10
                </p>
              </div>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-paper text-ink-950 shadow-lg transition-transform duration-300 group-hover:scale-110">
                <Play className="ml-0.5 h-4 w-4 fill-current" />
              </span>
            </div>
          </div>

          {/* continue watching */}
          <p className="tc mt-4 text-[9px] font-semibold uppercase text-muted">
            Continue watching
          </p>
          <div className="mt-2 space-y-2.5">
            {continueWatching.map(({ poster, progress, label }) => (
              <div key={poster.id} className="flex items-center gap-3 rounded-xl border border-line bg-ink-800 p-2">
                <img
                  src={poster.img}
                  alt=""
                  className="h-11 w-9 rounded-md border border-line object-cover"
                  loading="lazy"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12px] font-semibold text-paper">{poster.title}</p>
                  <p className="truncate text-[10px] text-muted">{label}</p>
                  <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-accent-500"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                </div>
                <Play className="h-3.5 w-3.5 shrink-0 text-muted" />
              </div>
            ))}
          </div>

          {/* bottom nav */}
          <div className="mt-4 flex items-center justify-around rounded-full border border-line bg-ink-800 py-2.5 text-muted">
            <Home className="h-4 w-4 text-paper" />
            <Search className="h-4 w-4" />
            <Bookmark className="h-4 w-4" />
            <User className="h-4 w-4" />
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Hero() {
  const sectionRef = useRef<HTMLElement>(null);

  const handleMouse = (e: React.MouseEvent) => {
    const el = sectionRef.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const rect = el.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width - 0.5;
    const y = (e.clientY - rect.top) / rect.height - 0.5;
    el.style.setProperty("--px", x.toFixed(3));
    el.style.setProperty("--py", y.toFixed(3));
  };

  return (
    <section
      id="top"
      ref={sectionRef}
      onMouseMove={handleMouse}
      className="grain relative overflow-hidden pb-16 pt-10 sm:pt-14 lg:pb-24 lg:pt-16"
      aria-label="Cinelab introduction"
    >
      {/* ambient background: projector beam + warm glow */}
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <div className="beam absolute -right-8 top-16 hidden h-[560px] w-[720px] lg:block" />
        <div className="glow-soft absolute -top-44 left-1/2 h-[540px] w-[860px] -translate-x-1/2 rounded-full" />
        <div className="absolute inset-0 opacity-60" style={{
          background:
            "radial-gradient(560px circle at calc(56% + var(--px, 0) * 180px) calc(38% + var(--py, 0) * 140px), rgba(226,179,95,0.13), transparent 65%)",
        }} />
        <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-ink-950 to-transparent" />
      </div>

      <div className="relative mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 items-center gap-14 lg:grid-cols-2 lg:gap-12">
          {/* Copy */}
          <div className="max-w-xl">
            <Reveal>
              <h1 className="mt-6 font-display text-[3.1rem] font-semibold leading-[1.0] tracking-tight text-paper sm:text-6xl lg:text-[4.4rem]">
                Cinema,
                <br />
                <span className="font-light italic text-accent-400">minus the crowd.</span>
              </h1>
            </Reveal>

            <Reveal delay={200}>
              <p className="mt-6 max-w-md text-lg leading-relaxed text-muted">
                Cinelab is the free, open-source media centre for your PC — Windows &amp; Linux,
                ready to download today. Add community extensions once and your films, series and
                anime play beautifully,{" "}
                <span className="font-medium text-paper">everywhere.</span>
              </p>
            </Reveal>

            <Reveal delay={300}>
              <div className="mt-9 flex flex-wrap items-center gap-4">
                <a
                  href="#download"
                  className="group inline-flex items-center gap-2.5 rounded-full bg-accent-500 px-7 py-3.5 text-base font-semibold text-white transition-all duration-300 hover:bg-accent-400 active:scale-[0.98]"
                >
                  <Download className="h-5 w-5" />
                  Download Cinelab
                </a>
                <a
                  href="https://github.com/Su-borno7/Cinelab"
                  target="_blank"
                  rel="noreferrer"
                  className="group inline-flex items-center gap-2.5 rounded-full border border-line px-6 py-3.5 text-base font-semibold text-paper transition-all duration-300 hover:border-accent-500/60 hover:text-accent-400 active:scale-[0.98]"
                >
                  <Code2 className="h-5 w-5" />
                  View on GitHub
                </a>
              </div>
            </Reveal>

            <Reveal delay={400}>
              <ul className="tc mt-8 flex flex-wrap gap-x-5 gap-y-2 text-[11px] font-medium uppercase text-muted">
                {["No account", "No subscription", "No ads", "GPL-3.0"].map((chip) => (
                  <li key={chip} className="flex items-center gap-1.5">
                    <Check className="h-3.5 w-3.5 text-accent-400" strokeWidth={3} /> {chip}
                  </li>
                ))}
              </ul>
            </Reveal>
          </div>

          {/* Visual: projector beam + contact sheet behind the phone */}
          <Reveal variant="zoom" delay={220} className="relative">
            <div
              className="relative transition-transform duration-300 ease-out"
              style={{
                transform:
                  "perspective(1200px) rotateY(calc(var(--px, 0) * 5deg)) rotateX(calc(var(--py, 0) * -5deg))",
              }}
            >
              {/* contact sheet backdrop */}
              <div
                className="pointer-events-none absolute -right-6 top-8 hidden select-none opacity-70 md:block lg:-right-10"
                aria-hidden="true"
                style={{ WebkitMaskImage: "radial-gradient(closest-side, black 62%, transparent 100%)", maskImage: "radial-gradient(closest-side, black 62%, transparent 100%)" }}
              >
                <p className="tc mb-1.5 text-right text-[9px] uppercase text-muted/80">Contact sheet · Reel 01</p>
                <div className="grid grid-cols-4 gap-1.5">
                  {sheet.map((poster, i) => (
                    <figure key={poster.id} className="relative">
                      <img
                        src={poster.img}
                        alt=""
                        loading="lazy"
                        className="aspect-[2/3] w-24 rounded-sm border border-line object-cover xl:w-28"
                      />
                      <figcaption className="tc absolute bottom-1 left-1 rounded-sm bg-black/70 px-1 text-[8px] text-paper/85">
                        {String(i + 1).padStart(2, "0")}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              </div>

              <PhoneMockup />
            </div>
          </Reveal>
        </div>

        {/* sprocket divider */}
        <div className="sprocket mt-16 lg:mt-20" aria-hidden="true" />

        {/* Stats band */}
        <Reveal delay={150}>
          <dl className="mt-8 grid grid-cols-2 gap-8 pb-2 lg:grid-cols-4">
            {stats.map((s) => (
              <div key={s.label} className="lg:border-l lg:border-line lg:pl-6 lg:first:border-0 lg:first:pl-0">
                <dd className="font-display text-3xl font-semibold text-paper sm:text-4xl">
                  <CountUp value={s.value} decimals={s.decimals} />
                  <span className="text-accent-400">{s.suffix}</span>
                </dd>
                <dt className="mt-1.5 text-sm text-muted">{s.label}</dt>
              </div>
            ))}
          </dl>
        </Reveal>
      </div>
    </section>
  );
}
