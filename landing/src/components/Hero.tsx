import { useRef } from "react";
import {
  Bookmark,
  Check,
  Download,
  Home,
  Play,
  Search,
  ShieldCheck,
  Sparkles,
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

export function PhoneMockup() {
  return (
    <div className="relative mx-auto w-[290px] sm:w-[320px]">
      {/* device frame */}
      <div className="relative overflow-hidden rounded-[2.9rem] border border-white/15 bg-ink-900 shadow-[0_50px_120px_-20px_rgba(229,9,20,0.45)] ring-1 ring-black/60">
        {/* notch */}
        <div className="absolute left-1/2 top-2.5 z-20 h-5 w-24 -translate-x-1/2 rounded-full bg-black/90" aria-hidden="true" />
        <div className="relative px-4 pb-5 pt-10">
          {/* app header */}
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-zinc-500">Good evening</p>
              <p className="font-display text-[15px] font-semibold text-white">What’s on tonight?</p>
            </div>
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-[#E50914] to-[#E50914] text-[11px] font-bold text-white">
              A
            </span>
          </div>

          {/* search */}
          <div className="mt-3.5 flex items-center gap-2 rounded-full border border-white/8 bg-white/[0.04] px-3.5 py-2 text-[11px] text-zinc-500">
            <Search className="h-3.5 w-3.5" />
            Movies, series, anime…
          </div>

          {/* featured title */}
          <div className="group relative mt-4 overflow-hidden rounded-3xl">
            <img
              src={featured.img}
              alt={`${featured.title} key art`}
              className="poster-edge aspect-[16/10] w-full object-cover transition-transform duration-700 group-hover:scale-105"
              loading="eager"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/10 to-transparent" />
            <span className="glass absolute left-3 top-3 rounded-full px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-white">
              {featured.quality}
            </span>
            <div className="absolute inset-x-3 bottom-3 flex items-end justify-between gap-2">
              <div>
                <p className="font-display text-[15px] font-bold leading-tight text-white">{featured.title}</p>
                <p className="text-[10px] text-zinc-300">
                  {featured.year} · {featured.genre} · ★ {featured.rating.toFixed(1)}
                </p>
              </div>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-ink-950 shadow-lg shadow-black/40 transition-transform duration-300 group-hover:scale-110">
                <Play className="ml-0.5 h-4 w-4 fill-current" />
              </span>
            </div>
          </div>

          {/* continue watching */}
          <p className="mt-4 text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-400">
            Continue watching
          </p>
          <div className="mt-2 space-y-2.5">
            {continueWatching.map(({ poster, progress, label }) => (
              <div key={poster.id} className="flex items-center gap-3 rounded-2xl border border-white/5 bg-white/[0.03] p-2">
                <img
                  src={poster.img}
                  alt=""
                  className="poster-edge h-11 w-9 rounded-lg object-cover"
                  loading="lazy"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12px] font-semibold text-white">{poster.title}</p>
                  <p className="truncate text-[10px] text-zinc-500">{label}</p>
                  <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#E50914] to-[#E50914]"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                </div>
                <Play className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
              </div>
            ))}
          </div>

          {/* bottom nav */}
          <div className="mt-4 flex items-center justify-around rounded-full border border-white/5 bg-white/[0.03] py-2.5 text-zinc-500">
            <Home className="h-4 w-4 text-white" />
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
      className="grain relative overflow-hidden pb-16 pt-32 sm:pt-40 lg:pb-24"
      aria-label="Cinelab introduction"
    >
      {/* ambient background */}
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <div className="animate-glow absolute -top-40 left-1/2 h-[560px] w-[900px] -translate-x-1/2 rounded-full bg-[#E50914]/25 blur-[140px]" />
        <div className="absolute right-[-180px] top-1/3 h-[420px] w-[420px] rounded-full bg-[#E50914]/15 blur-[120px]" />
        <div className="absolute left-[-160px] top-2/3 h-[380px] w-[380px] rounded-full bg-[#E50914]/10 blur-[120px]" />
        <div
          className="absolute inset-0 opacity-60"
          style={{
            background:
              "radial-gradient(600px circle at calc(50% + var(--px, 0) * 220px) calc(30% + var(--py, 0) * 160px), rgba(229,9,20,0.14), transparent 65%)",
          }}
        />
        <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-ink-950 to-transparent" />
      </div>

      <div className="relative mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 items-center gap-16 lg:grid-cols-2 lg:gap-10">
          {/* Copy */}
          <div className="max-w-xl">
            <Reveal>
              <span className="glass inline-flex items-center gap-2 rounded-full py-1.5 pl-2 pr-4 text-xs font-medium text-zinc-200">
                <span className="flex items-center gap-1 rounded-full bg-gradient-to-r from-[#E50914] to-[#E50914] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                  <Sparkles className="h-3 w-3" /> New
                </span>
                Free &amp; open source · Android &amp; TV, Windows &amp; Linux
              </span>
            </Reveal>

            <Reveal delay={110}>
              <h1 className="mt-6 font-display text-[2.65rem] font-bold leading-[1.04] tracking-tight text-white sm:text-6xl lg:text-[4.2rem]">
                Every movie, series &amp; anime you love —
                <span className="shimmer-text block font-accent font-normal italic tracking-normal">
                  in one beautiful app.
                </span>
              </h1>
            </Reveal>

            <Reveal delay={220}>
              <p className="mt-6 text-lg leading-relaxed text-zinc-400">
                Cinelab turns your phone and PC into a private cinema — a fast, gorgeous
                streaming home powered by community extensions.{" "}
                <span className="font-medium text-zinc-200">No account. No subscription. No ads. Ever.</span>
              </p>
            </Reveal>

            <Reveal delay={330}>
              <div className="mt-9 flex flex-wrap items-center gap-4">
                <a
                  href="#download"
                  className="btn-sheen inline-flex items-center gap-2.5 rounded-full bg-gradient-to-r from-[#E50914] via-[#E50914] to-[#E50914] px-7 py-3.5 text-base font-semibold text-white shadow-xl shadow-[#E50914]/30 transition-all duration-300 hover:scale-[1.03] hover:shadow-[#E50914]/50 active:scale-[0.98]"
                >
                  <Download className="h-5 w-5" />
                  Download free
                </a>
                <a
                  href="#showcase"
                  className="glass group inline-flex items-center gap-2.5 rounded-full px-6 py-3.5 text-base font-semibold text-white transition-all duration-300 hover:bg-white/10 active:scale-[0.98]"
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white text-ink-950 transition-transform duration-300 group-hover:scale-110">
                    <Play className="ml-px h-3 w-3 fill-current" />
                  </span>
                  See it in action
                </a>
              </div>
            </Reveal>

            <Reveal delay={440}>
              <div className="mt-9 flex flex-wrap items-center gap-x-6 gap-y-4">
                <div className="flex items-center gap-3">
                  <span className="glass flex h-11 w-11 items-center justify-center rounded-2xl">
                    <ShieldCheck className="h-5 w-5 text-emerald-400" />
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-white">GPL-3.0 open source</p>
                    <p className="text-xs text-zinc-500">Audit the code — nothing hidden</p>
                  </div>
                </div>
                <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-medium text-zinc-400">
                  {["No account", "No ads", "Open source"].map((chip) => (
                    <li key={chip} className="flex items-center gap-1.5">
                      <Check className="h-3.5 w-3.5 text-emerald-400" /> {chip}
                    </li>
                  ))}
                </ul>
              </div>
            </Reveal>
          </div>

          {/* Visual */}
          <Reveal variant="zoom" delay={250} className="relative">
            <div
              className="relative transition-transform duration-300 ease-out"
              style={{
                transform:
                  "perspective(1200px) rotateY(calc(var(--px, 0) * 6deg)) rotateX(calc(var(--py, 0) * -6deg))",
              }}
            >
              <div
                className="animate-glow pointer-events-none absolute left-1/2 top-1/2 h-[420px] w-[420px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#E50914]/30 blur-[100px]"
                aria-hidden="true"
              />
              <PhoneMockup />

              {/* floating cards */}
              <div
                className="glass animate-float absolute -right-2 top-16 hidden w-44 rounded-3xl p-3.5 shadow-2xl shadow-black/40 sm:block lg:-right-6"
                style={{ transform: "translate(calc(var(--px, 0) * -14px), calc(var(--py, 0) * -10px))" }}
              >
                <ShieldCheck className="h-5 w-5 text-emerald-400" />
                <p className="mt-1.5 font-display text-xl font-bold text-white">$0 forever</p>
                <p className="text-[11px] leading-snug text-zinc-400">No account. No card. No catch.</p>
              </div>

              <div
                className="glass animate-float-slow absolute -left-3 top-1/3 hidden w-52 rounded-3xl p-3.5 shadow-2xl shadow-black/40 sm:block lg:-left-10"
                style={{ transform: "translate(calc(var(--px, 0) * 16px), calc(var(--py, 0) * 12px))" }}
              >
                <div className="flex items-center gap-2.5">
                  <img src={byId("breaking-bad").img} alt="" className="poster-edge h-10 w-8 rounded-lg object-cover" loading="lazy" />
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-[#ff6b6b]">Now playing</p>
                    <p className="truncate text-[13px] font-semibold text-white">Breaking Bad · S5 E14</p>
                  </div>
                  <span className="ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white text-ink-950">
                    <Play className="ml-px h-3 w-3 fill-current" />
                  </span>
                </div>
                <div className="mt-3 h-1 overflow-hidden rounded-full bg-white/10">
                  <div className="h-full w-2/5 rounded-full bg-gradient-to-r from-[#E50914] to-[#E50914]" style={{ animation: "progress-indeterminate 3.2s ease-in-out infinite alternate" }} />
                </div>
              </div>

              <div
                className="glass animate-float absolute -bottom-4 right-6 flex items-center gap-2 rounded-full py-2 pl-2.5 pr-4 shadow-xl shadow-black/40"
                style={{ animationDelay: "1.2s", transform: "translate(calc(var(--px, 0) * -10px), calc(var(--py, 0) * -8px))" }}
              >
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                <span className="text-xs font-semibold text-white">0 ads. 0 trackers. Forever.</span>
              </div>
            </div>
          </Reveal>
        </div>

        {/* Stats band */}
        <Reveal delay={150}>
          <dl className="mt-20 grid grid-cols-2 gap-8 border-t border-white/5 pt-10 lg:mt-24 lg:grid-cols-4">
            {stats.map((s) => (
              <div key={s.label} className="text-center lg:text-left">
                <dd className="font-display text-3xl font-bold text-white sm:text-4xl">
                  <CountUp value={s.value} decimals={s.decimals} />
                  <span className="text-gradient">{s.suffix}</span>
                </dd>
                <dt className="mt-1.5 text-sm text-zinc-500">{s.label}</dt>
              </div>
            ))}
          </dl>
        </Reveal>
      </div>
    </section>
  );
}
