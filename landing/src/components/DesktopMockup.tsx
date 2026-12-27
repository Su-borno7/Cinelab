import {
  Bookmark,
  Download,
  Home,
  Play,
  Search,
  Settings,
} from "lucide-react";
import { darkPosters } from "../data/content";

const byId = (id: string) => darkPosters.find((poster) => poster.id === id)!;
const pcRows = [
  { poster: byId("breaking-bad"), label: "Breaking Bad · S5 E14", progress: 78 },
  { poster: byId("wednesday"), label: "Wednesday · Never Grow Up", progress: 42 },
];

/**
 * Sleek desktop frame — a render of the actual PC app (sidebar + resume
 * rail over a hero still). Shared by the hero and the device comparison;
 * `className` controls the outer width.
 */
export default function DesktopMockup({ className = "max-w-[420px]" }: { className?: string }) {
  const nav = [
    { icon: Home, label: "Home", active: true },
    { icon: Search, label: "Discover", active: false },
    { icon: Bookmark, label: "Library", active: false },
    { icon: Download, label: "Downloads", active: false },
    { icon: Settings, label: "Settings", active: false },
  ];

  return (
    <div className={`relative mx-auto w-full ${className}`} aria-hidden="true">
      <div className="overflow-hidden rounded-2xl border border-line bg-ink-800 shadow-[0_35px_80px_-35px_rgba(0,0,0,0.9)] ring-1 ring-black/70">
        {/* title bar */}
        <div className="relative flex h-8 items-center border-b border-black/60 bg-ink-900 px-3">
          <div className="flex gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#e50914]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#ffffff]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#404040]" />
          </div>
          <p className="absolute left-1/2 -translate-x-1/2 text-[9px] font-medium text-muted">Cinelab — Desktop</p>
        </div>

        <div className="flex h-[245px] bg-ink-950 sm:h-[270px]">
          {/* sidebar */}
          <div className="flex w-16 shrink-0 flex-col gap-1 border-r border-line/70 bg-ink-900 p-2 sm:w-20">
            <p className="mb-1 px-1 font-display text-[10px] font-extrabold tracking-[0.18em] text-accent-400 sm:text-[11px]">CINELAB</p>
            {nav.map((item) => (
              <div
                key={item.label}
                className={`flex items-center gap-1.5 rounded-lg px-1.5 py-1.5 text-[7px] font-medium sm:text-[8px] ${
                  item.active ? "bg-accent-500 text-white" : "text-muted"
                }`}
              >
                <item.icon className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </div>
            ))}
          </div>

          {/* main pane */}
          <div className="min-w-0 flex-1 p-2 sm:p-3">
            <div className="flex items-center gap-2 rounded-full border border-line/70 bg-white/[0.04] px-2.5 py-1.5 text-[8px] text-muted sm:text-[9px]">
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
              <p className="text-[7px] font-semibold uppercase tracking-[0.16em] text-muted/70 sm:text-[8px]">Continue watching</p>
              {pcRows.map((row) => (
                <div key={row.poster.id} className="flex items-center gap-2 rounded-lg bg-white/[0.03] p-1.5">
                  <img src={row.poster.img} alt="" className="h-8 w-6 rounded object-cover sm:h-9 sm:w-7" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[7px] font-semibold text-paper/90 sm:text-[8px]">{row.label}</p>
                    <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/10">
                      <div className="h-full rounded-full bg-accent-500" style={{ width: `${row.progress}%` }} />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="mx-auto h-6 w-20 bg-gradient-to-b from-zinc-700 to-zinc-900 sm:h-7 sm:w-24" />
      <div className="mx-auto h-1.5 w-40 rounded-xl bg-ink-700 sm:w-52" />
    </div>
  );
}
