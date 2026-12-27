import {
  Bookmark,
  Home,
  Monitor,
  Play,
  Search,
  Smartphone,
  Tv,
  User,
} from "lucide-react";
import { Reveal } from "../hooks/useReveal";
import { darkPosters, posters } from "../data/content";
import DesktopMockup from "./DesktopMockup";

const byId = (id: string) => darkPosters.find((poster) => poster.id === id)!;
const tvPosters = [byId("dune-part-two"), byId("oppenheimer"), byId("breaking-bad"), byId("wednesday")];

/* PhoneMockup data (the mobile home screen) — kept separate from the PC frame rows */
const heroPoster = posters[0];
const byPosterId = (id: string) => posters.find((poster) => poster.id === id)!;
const continueWatching = [
  { poster: byPosterId("breaking-bad"), progress: 78, label: "S5 · E14 “Ozymandias”" },
  { poster: byPosterId("demon-slayer"), progress: 42, label: "Entertainment District Arc" },
];

function TvFrame() {
  return (
    <div className="relative mx-auto w-full max-w-[620px]" aria-hidden="true">
      <div className="rounded-[1.4rem] border border-line bg-black p-2 shadow-[0_45px_100px_-35px_rgba(0,0,0,0.85)] ring-1 ring-black/80">
        <div className="relative aspect-[16/9] overflow-hidden rounded-[1rem] bg-ink-950">
          <div className="absolute inset-0 opacity-80">
            <div className="absolute -right-16 -top-20 h-48 w-64 rounded-full glow-soft" />
            <div className="absolute -bottom-24 left-20 h-56 w-72 rounded-full glow-soft" />
          </div>
          <div className="relative flex h-full flex-col px-4 py-3 sm:px-5 sm:py-4">
            <div className="flex items-center justify-between">
              <p className="font-display text-[10px] font-extrabold tracking-[0.22em] text-accent-400 sm:text-[11px]">
                CINELAB
              </p>
              <div className="flex items-center gap-3 text-[8px] text-muted sm:text-[9px]">
                <span>Android TV</span>
                <span>21:30</span>
              </div>
            </div>

            <div className="mt-2 sm:mt-3">
              <p className="text-[7px] font-medium uppercase tracking-[0.2em] text-muted/70 sm:text-[8px]">
                Good evening
              </p>
              <p className="font-display text-sm font-extrabold text-paper sm:text-lg">What’s on tonight?</p>
            </div>

            <div className="mt-2 min-h-0 flex-1 sm:mt-3">
              <p className="text-[7px] font-semibold uppercase tracking-[0.18em] text-muted sm:text-[8px]">
                Continue watching
              </p>
              <div className="mt-1.5 flex gap-1.5 sm:gap-2">
                {tvPosters.map((poster, index) => (
                  <div
                    key={poster.id}
                    className={`relative aspect-[2/3] w-[19%] shrink-0 overflow-hidden rounded-md border sm:rounded-lg ${
                      index === 0
                        ? "border-accent-500 ring-2 ring-accent-500/70"
                        : "border-line opacity-75"
                    }`}
                  >
                    <img src={poster.img} alt="" className="h-full w-full object-cover" />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
                    {index === 0 && (
                      <div className="absolute inset-x-1.5 bottom-1.5 h-1 overflow-hidden rounded-full bg-white/20">
                        <div className="h-full w-[68%] rounded-full bg-accent-500" />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between text-[7px] text-muted/70 sm:text-[8px]">
              <span className="flex items-center gap-1"><span className="inline-block h-1.5 w-1.5 rounded-full bg-white" /> Extensions ready</span>
              <span>OK Play · Back Exit</span>
            </div>
          </div>
        </div>
      </div>
      <div className="mx-auto h-5 w-24 rounded-b-xl bg-black sm:h-6 sm:w-32" />
      <div className="mx-auto h-1.5 w-40 rounded-full bg-ink-700 sm:h-2 sm:w-52" />
    </div>
  );
}

function PhoneMockup() {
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
              <p className="font-display text-[15px] font-extrabold text-paper">What’s on tonight?</p>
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
              src={heroPoster.img}
              alt={`${heroPoster.title} key art`}
              className="aspect-[16/10] w-full object-cover transition-transform duration-700 group-hover:scale-105"
              loading="eager"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/10 to-transparent" />
            <span className="tc absolute left-3 top-3 rounded-sm border border-white/20 bg-black/60 px-2 py-0.5 text-[9px] font-semibold uppercase text-paper">
              {heroPoster.quality}
            </span>
            <div className="absolute inset-x-3 bottom-3 flex items-end justify-between gap-2">
              <div>
                <p className="font-display text-[15px] font-extrabold leading-tight text-paper">{heroPoster.title}</p>
                <p className="tc mt-0.5 text-[9px] text-muted">
                  {heroPoster.year} · {heroPoster.genre} · {heroPoster.rating.toFixed(1)} / 10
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
const frames = [
  {
    icon: Smartphone,
    title: "Android",
    detail: "In development — coming soon",
    body: "Touch-first browsing, downloads and the in-app updater. The Android build is being rebuilt right now.",
  },
  {
    icon: Tv,
    title: "Android TV",
    detail: "In development — coming soon",
    body: "The same APK ships a TV banner and remote-friendly layouts for the living room.",
  },
  {
    icon: Monitor,
    title: "PC",
    detail: "Windows & Linux — available today",
    body: "Keyboard navigation, desktop playback and the full extension manager.",
  },
];

export default function DeviceShowcase() {
  return (
    <section id="devices" className="relative overflow-x-hidden py-16 sm:py-20" aria-label="Cinelab on every screen">
      <div
        className="pointer-events-none absolute left-1/2 top-1/2 h-[520px] w-[900px] -translate-x-1/2 -translate-y-1/2 rounded-full glow-soft"
        aria-hidden="true"
      />
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal className="mx-auto max-w-3xl text-center">
          <h2 className="mt-3 font-display text-3xl font-extrabold tracking-[-0.02em] text-paper sm:text-5xl">
            Pocket, TV or <span className="font-accent font-light italic text-accent-400">PC.</span>
          </h2>
          <p className="mt-4 text-base leading-relaxed text-muted sm:text-lg">
            Same library, same watch progress, same extensions — rendered for touch, D-pad and desktop.
          </p>
        </Reveal>

        <div className="mt-12 grid grid-cols-1 items-end gap-12 lg:grid-cols-12 lg:gap-7 xl:gap-10">
          <Reveal delay={80} className="text-center lg:col-span-3">
            <PhoneMockup />
            <div className="mt-6">
              <p className="inline-flex items-center gap-2 font-display text-lg font-extrabold text-paper">
                <Smartphone className="h-5 w-5 text-accent-400" /> Android
              </p>
              <p className="mt-1 tc text-[10px] font-medium uppercase text-accent-400">{frames[0].detail}</p>
              <p className="mx-auto mt-2 max-w-[17rem] text-sm leading-relaxed text-muted">{frames[0].body}</p>
            </div>
          </Reveal>

          <Reveal delay={160} variant="zoom" className="text-center lg:col-span-6">
            <TvFrame />
            <div className="mt-6">
              <p className="inline-flex items-center gap-2 font-display text-lg font-extrabold text-paper">
                <Tv className="h-5 w-5 text-accent-400" /> Android TV
              </p>
              <p className="mt-1 tc text-[10px] font-medium uppercase text-accent-400">{frames[1].detail}</p>
              <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">{frames[1].body}</p>
            </div>
          </Reveal>

          <Reveal delay={240} className="text-center lg:col-span-3">
            <DesktopMockup />
            <div className="mt-6">
              <p className="inline-flex items-center gap-2 font-display text-lg font-extrabold text-paper">
                <Monitor className="h-5 w-5 text-accent-400" /> PC
              </p>
              <p className="mt-1 tc text-[10px] font-medium uppercase text-accent-400">{frames[2].detail}</p>
              <p className="mx-auto mt-2 max-w-[17rem] text-sm leading-relaxed text-muted">{frames[2].body}</p>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
