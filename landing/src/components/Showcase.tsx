import { useMemo, useState } from "react";
import { Play, Plus, Star } from "lucide-react";
import { Reveal } from "../hooks/useReveal";
import { SectionHeading } from "./Features";
import { posters, type Poster } from "../data/content";
import { cn } from "../utils/cn";

const tabs = [
  { id: "all", label: "All titles" },
  { id: "movies", label: "Movies" },
  { id: "series", label: "Series" },
  { id: "anime", label: "Anime" },
  { id: "family", label: "Family" },
] as const;

type TabId = (typeof tabs)[number]["id"];

function PosterCard({ poster, index }: { poster: Poster; index: number }) {
  return (
    <article
      className="pop-in group relative overflow-hidden rounded-3xl border border-white/8 bg-ink-800 focus-within:border-fuchsia-400/50"
      style={{ animationDelay: `${index * 70}ms` }}
    >
      <img
        src={poster.img}
        alt={`${poster.title} poster art`}
        className="aspect-[2/3] w-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.07]"
        loading="lazy"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/15 to-transparent opacity-90 transition-opacity duration-500 group-hover:opacity-100" />

      <span className="glass absolute left-3 top-3 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
        {poster.quality}
      </span>
      <span className="glass absolute right-3 top-3 flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold text-white">
        <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-400" />
        {poster.rating.toFixed(1)}
      </span>

      {/* hover play */}
      <div className="absolute inset-0 flex items-center justify-center opacity-0 transition-all duration-500 group-hover:opacity-100">
        <span className="flex h-14 w-14 scale-75 items-center justify-center rounded-full bg-white/95 text-ink-950 shadow-2xl shadow-black/50 backdrop-blur transition-transform duration-500 group-hover:scale-100">
          <Play className="ml-1 h-6 w-6 fill-current" />
        </span>
      </div>

      <div className="absolute inset-x-0 bottom-0 p-4">
        <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-fuchsia-300">
          {poster.categoryLabel}
        </p>
        <h3 className="mt-1 font-display text-lg font-bold leading-tight text-white">{poster.title}</h3>
        <div className="mt-1.5 flex items-center justify-between text-xs text-zinc-400">
          <span>
            {poster.year} · {poster.genre}
          </span>
          <span>{poster.duration}</span>
        </div>
        <button
          type="button"
          aria-label={`Add ${poster.title} to your watchlist`}
          className="mt-3 flex w-full translate-y-1 items-center justify-center gap-1.5 rounded-full bg-white/10 py-2 text-xs font-semibold text-white opacity-0 backdrop-blur transition-all duration-500 hover:bg-white/20 group-hover:translate-y-0 group-hover:opacity-100"
        >
          <Plus className="h-3.5 w-3.5" /> My List
        </button>
      </div>
    </article>
  );
}

export default function Showcase() {
  const [active, setActive] = useState<TabId>("all");

  const filtered = useMemo(
    () => (active === "all" ? posters : posters.filter((p) => p.category === active)),
    [active],
  );

  return (
    <section id="showcase" className="relative scroll-mt-28 py-20 sm:py-28" aria-label="Content showcase">
      <div
        className="pointer-events-none absolute right-0 top-40 h-[380px] w-[380px] rounded-full bg-fuchsia-700/10 blur-[130px]"
        aria-hidden="true"
      />
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeading
          eyebrow="Product showcase"
          title={
            <>
              One library, <span className="font-accent font-normal italic text-gradient">every mood</span>
            </>
          }
          sub="Blockbusters, binge-worthy sagas, beloved anime and family favourites — beautifully organised the moment you add your sources."
        />

        {/* Tabs */}
        <Reveal delay={150}>
          <div
            className="mt-10 flex flex-wrap justify-center gap-2"
            role="tablist"
            aria-label="Filter titles by category"
          >
            {tabs.map((tab) => {
              const count = tab.id === "all" ? posters.length : posters.filter((p) => p.category === tab.id).length;
              const isActive = active === tab.id;
              return (
                <button
                  key={tab.id}
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActive(tab.id)}
                  className={cn(
                    "rounded-full px-5 py-2.5 text-sm font-semibold transition-all duration-300 active:scale-95",
                    isActive
                      ? "bg-gradient-to-r from-violet-500 via-fuchsia-500 to-rose-500 text-white shadow-lg shadow-fuchsia-500/30"
                      : "glass text-zinc-300 hover:bg-white/10 hover:text-white",
                  )}
                >
                  {tab.label}
                  <span className={cn("ml-2 text-xs", isActive ? "text-white/75" : "text-zinc-500")}>
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </Reveal>

        {/* Grid */}
        <div key={active} className="mt-10 grid grid-cols-2 gap-4 sm:gap-5 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((poster, i) => (
            <PosterCard key={poster.id} poster={poster} index={i} />
          ))}
          {/* CTA tile */}
          <a
            href="#download"
            className="pop-in group relative flex aspect-[2/3] flex-col items-center justify-center gap-3 overflow-hidden rounded-3xl border border-dashed border-fuchsia-400/30 bg-gradient-to-b from-fuchsia-500/10 to-transparent p-6 text-center transition-colors duration-300 hover:border-fuchsia-400/60 hover:bg-fuchsia-500/15"
            style={{ animationDelay: `${filtered.length * 70}ms` }}
          >
            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-rose-500 shadow-lg shadow-fuchsia-500/40 transition-transform duration-500 group-hover:scale-110 group-hover:-rotate-6">
              <Plus className="h-7 w-7 text-white" />
            </span>
            <p className="font-display text-lg font-bold text-white">Endless more titles</p>
            <p className="text-sm leading-relaxed text-zinc-400">
              Every source you add, in one gorgeous library.
            </p>
            <span className="mt-1 text-sm font-semibold text-fuchsia-300">Download Cinelab →</span>
          </a>
        </div>

        <Reveal delay={120}>
          <p className="mx-auto mt-10 max-w-xl text-center text-xs leading-relaxed text-zinc-600">
            Posters are official promotional one-sheets © their respective studios and
            distributors, shown for identification only. Availability depends on the community
            extensions you add.
          </p>
        </Reveal>
      </div>
    </section>
  );
}
