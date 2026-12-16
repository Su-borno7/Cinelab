import {
  Bookmark,
  Download,
  Home,
  Monitor,
  Play,
  Search,
  Settings,
  Smartphone,
  Tv,
} from "lucide-react";
import { Reveal } from "../hooks/useReveal";
import { darkPosters } from "../data/content";
import { PhoneMockup } from "./Hero";

const byId = (id: string) => darkPosters.find((poster) => poster.id === id)!;
const tvPosters = [byId("dune-part-two"), byId("oppenheimer"), byId("breaking-bad"), byId("wednesday")];
const pcRows = [
  { poster: byId("breaking-bad"), label: "Breaking Bad · S5 E14", progress: 78 },
  { poster: byId("wednesday"), label: "Wednesday · Never Grow Up", progress: 42 },
];

function TvFrame() {
  return (
    <div className="relative mx-auto w-full max-w-[620px]" aria-hidden="true">
      <div className="rounded-[1.4rem] border border-white/15 bg-black p-2 shadow-[0_45px_100px_-35px_rgba(229,9,20,0.55)] ring-1 ring-black/80">
        <div className="relative aspect-[16/9] overflow-hidden rounded-[1rem] bg-[#101010]">
          <div className="absolute inset-0 opacity-80">
            <div className="absolute -right-16 -top-20 h-48 w-64 rounded-full bg-[#E50914]/25 blur-3xl" />
            <div className="absolute -bottom-24 left-20 h-56 w-72 rounded-full bg-[#E50914]/15 blur-3xl" />
          </div>
          <div className="relative flex h-full flex-col px-4 py-3 sm:px-5 sm:py-4">
            <div className="flex items-center justify-between">
              <p className="font-display text-[10px] font-extrabold tracking-[0.22em] text-[#ff4d4d] sm:text-[11px]">
                CINELAB
              </p>
              <div className="flex items-center gap-3 text-[8px] text-zinc-500 sm:text-[9px]">
                <span>Android TV</span>
                <span>21:30</span>
              </div>
            </div>

            <div className="mt-2 sm:mt-3">
              <p className="text-[7px] font-medium uppercase tracking-[0.2em] text-zinc-600 sm:text-[8px]">
                Good evening
              </p>
              <p className="font-display text-sm font-bold text-white sm:text-lg">What’s on tonight?</p>
            </div>

            <div className="mt-2 min-h-0 flex-1 sm:mt-3">
              <p className="text-[7px] font-semibold uppercase tracking-[0.18em] text-zinc-500 sm:text-[8px]">
                Continue watching
              </p>
              <div className="mt-1.5 flex gap-1.5 sm:gap-2">
                {tvPosters.map((poster, index) => (
                  <div
                    key={poster.id}
                    className={`relative aspect-[2/3] w-[19%] shrink-0 overflow-hidden rounded-md border sm:rounded-lg ${
                      index === 0
                        ? "border-[#E50914] ring-2 ring-[#E50914]/80"
                        : "border-white/10 opacity-75"
                    }`}
                  >
                    <img src={poster.img} alt="" className="poster-edge h-full w-full object-cover" />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
                    {index === 0 && (
                      <div className="absolute inset-x-1.5 bottom-1.5 h-1 overflow-hidden rounded-full bg-white/20">
                        <div className="h-full w-[68%] rounded-full bg-[#E50914]" />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between text-[7px] text-zinc-600 sm:text-[8px]">
              <span className="flex items-center gap-1"><span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-400" /> Extensions ready</span>
              <span>OK Play · Back Exit</span>
            </div>
          </div>
        </div>
      </div>
      <div className="mx-auto h-5 w-24 rounded-b-xl bg-black sm:h-6 sm:w-32" />
      <div className="mx-auto h-1.5 w-40 rounded-full bg-zinc-700 sm:h-2 sm:w-52" />
    </div>
  );
}

function PcFrame() {
  const nav = [
    { icon: Home, label: "Home", active: true },
    { icon: Search, label: "Discover", active: false },
    { icon: Bookmark, label: "Library", active: false },
    { icon: Download, label: "Downloads", active: false },
    { icon: Settings, label: "Settings", active: false },
  ];

  return (
    <div className="relative mx-auto w-full max-w-[420px]" aria-hidden="true">
      <div className="overflow-hidden rounded-2xl border border-white/15 bg-[#1f1f1f] shadow-[0_35px_80px_-35px_rgba(0,0,0,0.9)] ring-1 ring-black/70">
        {/* title bar */}
        <div className="relative flex h-8 items-center border-b border-black/60 bg-[#181818] px-3">
          <div className="flex gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
          </div>
          <p className="absolute left-1/2 -translate-x-1/2 text-[9px] font-medium text-zinc-500">Cinelab — Desktop</p>
        </div>

        <div className="flex h-[245px] bg-[#141414] sm:h-[270px]">
          {/* sidebar */}
          <div className="flex w-16 shrink-0 flex-col gap-1 border-r border-white/5 bg-[#181818] p-2 sm:w-20">
            <p className="mb-1 px-1 font-display text-[10px] font-extrabold tracking-[0.18em] text-[#ff4d4d] sm:text-[11px]">CINELAB</p>
            {nav.map((item) => (
              <div
                key={item.label}
                className={`flex items-center gap-1.5 rounded-lg px-1.5 py-1.5 text-[7px] font-medium sm:text-[8px] ${
                  item.active ? "bg-[#E50914] text-white" : "text-zinc-500"
                }`}
              >
                <item.icon className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </div>
            ))}
          </div>

          {/* main pane */}
          <div className="min-w-0 flex-1 p-2 sm:p-3">
            <div className="flex items-center gap-2 rounded-full border border-white/5 bg-white/[0.04] px-2.5 py-1.5 text-[8px] text-zinc-500 sm:text-[9px]">
              <Search className="h-3 w-3" /> Search movies, series, anime…
            </div>
            <div className="relative mt-2 h-24 overflow-hidden rounded-xl sm:h-28">
              <img src="images/cinema.jpg" alt="" className="absolute inset-0 h-full w-full object-cover object-[center_35%]" />
              <div className="absolute inset-0 bg-gradient-to-r from-black/90 via-black/35 to-transparent" />
              <div className="relative flex h-full flex-col justify-end p-2">
                <p className="text-[8px] font-bold text-white sm:text-[10px]">Movie night, projected.</p>
                <div className="mt-1 inline-flex w-max items-center gap-1 rounded-full bg-white px-2 py-1 text-[7px] font-bold text-ink-950 sm:text-[8px]">
                  <Play className="h-2.5 w-2.5 fill-current" /> Resume watching
                </div>
              </div>
            </div>
            <div className="mt-2 space-y-1.5">
              <p className="text-[7px] font-semibold uppercase tracking-[0.16em] text-zinc-600 sm:text-[8px]">Continue watching</p>
              {pcRows.map((row) => (
                <div key={row.poster.id} className="flex items-center gap-2 rounded-lg bg-white/[0.03] p-1.5">
                  <img src={row.poster.img} alt="" className="poster-edge h-8 w-6 rounded object-cover sm:h-9 sm:w-7" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[7px] font-semibold text-zinc-200 sm:text-[8px]">{row.label}</p>
                    <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/10">
                      <div className="h-full rounded-full bg-[#E50914]" style={{ width: `${row.progress}%` }} />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="mx-auto h-6 w-20 bg-gradient-to-b from-zinc-700 to-zinc-900 sm:h-7 sm:w-24" />
      <div className="mx-auto h-1.5 w-40 rounded-xl bg-zinc-700 sm:w-52" />
    </div>
  );
}

const frames = [
  {
    icon: Smartphone,
    title: "Android",
    detail: "Phones & tablets · Android 7.0+",
    body: "Touch-first browsing, downloads and the in-app updater.",
  },
  {
    icon: Tv,
    title: "Android TV",
    detail: "Leanback launcher · D-pad ready",
    body: "The same APK ships a TV banner and remote-friendly layouts for the living room.",
  },
  {
    icon: Monitor,
    title: "PC",
    detail: "Windows & Linux",
    body: "Keyboard navigation, desktop playback and the full extension manager.",
  },
];

export default function DeviceShowcase() {
  return (
    <section id="devices" className="relative overflow-x-hidden py-16 sm:py-20" aria-label="Cinelab on every screen">
      <div
        className="pointer-events-none absolute left-1/2 top-1/2 h-[520px] w-[900px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#E50914]/10 blur-[160px]"
        aria-hidden="true"
      />
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal className="mx-auto max-w-3xl text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.28em] text-zinc-500">One cinema, every screen</p>
          <h2 className="mt-3 font-display text-3xl font-bold tracking-tight text-white sm:text-5xl">
            Pocket, TV or <span className="font-accent font-normal italic text-gradient">PC.</span>
          </h2>
          <p className="mt-4 text-base leading-relaxed text-zinc-400 sm:text-lg">
            Same library, same watch progress, same extensions — rendered for touch, D-pad and desktop.
          </p>
        </Reveal>

        <div className="mt-12 grid grid-cols-1 items-end gap-12 lg:grid-cols-12 lg:gap-7 xl:gap-10">
          <Reveal delay={80} className="text-center lg:col-span-3">
            <PhoneMockup />
            <div className="mt-6">
              <p className="inline-flex items-center gap-2 font-display text-lg font-bold text-white">
                <Smartphone className="h-5 w-5 text-[#ff6b6b]" /> Android
              </p>
              <p className="mt-1 text-xs font-semibold uppercase tracking-[0.18em] text-[#ff6b6b]/90">{frames[0].detail}</p>
              <p className="mx-auto mt-2 max-w-[17rem] text-sm leading-relaxed text-zinc-500">{frames[0].body}</p>
            </div>
          </Reveal>

          <Reveal delay={160} variant="zoom" className="text-center lg:col-span-6">
            <TvFrame />
            <div className="mt-6">
              <p className="inline-flex items-center gap-2 font-display text-lg font-bold text-white">
                <Tv className="h-5 w-5 text-[#ff6b6b]" /> Android TV
              </p>
              <p className="mt-1 text-xs font-semibold uppercase tracking-[0.18em] text-[#ff6b6b]/90">{frames[1].detail}</p>
              <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-zinc-500">{frames[1].body}</p>
            </div>
          </Reveal>

          <Reveal delay={240} className="text-center lg:col-span-3">
            <PcFrame />
            <div className="mt-6">
              <p className="inline-flex items-center gap-2 font-display text-lg font-bold text-white">
                <Monitor className="h-5 w-5 text-[#ff6b6b]" /> PC
              </p>
              <p className="mt-1 text-xs font-semibold uppercase tracking-[0.18em] text-[#ff6b6b]/90">{frames[2].detail}</p>
              <p className="mx-auto mt-2 max-w-[17rem] text-sm leading-relaxed text-zinc-500">{frames[2].body}</p>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
