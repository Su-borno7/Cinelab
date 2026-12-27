import { useMemo, useState } from "react";
import { Plus, Star } from "lucide-react";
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
      className="pop-in group relative overflow-hidden rounded-2xl border border-line bg-ink-800 focus-within:border-accent-500/60"
      style={{ animationDelay: `${index * 70}ms` }}
    >
      <img
        src={poster.img}
        alt={`${poster.title} poster art`}
        className="aspect-[2/3] w-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.07]"
        loading="lazy"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/15 to-transparent opacity-90 transition-opacity duration-500 group-hover:opacity-100" />

      <span className="tc absolute left-3 top-3 rounded-sm border border-white/15 bg-black/65 px-2 py-0.5 text-[9px] font-semibold uppercase text-paper">
        {poster.quality}
      </span>
      <span className="tc absolute right-3 top-3 flex items-center gap-1 rounded-sm border border-white/15 bg-black/65 px-2 py-0.5 text-[9px] font-semibold text-paper">
        <Star className="h-2.5 w-2.5 fill-white text-accent-400" />
        {poster.rating.toFixed(1)}
      </span>

      <div className="absolute inset-x-0 bottom-0 p-4">
        <p className="tc text-[9px] font-medium uppercase text-accent-400">
          {poster.categoryLabel}
        </p>
        <h3 className="mt-1 font-display text-lg font-extrabold leading-tight text-paper">{poster.title}</h3>
        <div className="mt-1.5 flex items-center justify-between text-xs text-muted">
          <span>
            {poster.year} · {poster.genre}
          </span>
          <span>{poster.duration}</span>
        </div>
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
    <section id="showcase" className="relative overflow-x-hidden scroll-mt-28 py-20 sm:py-28" aria-label="Content showcase">
      <div
        className="pointer-events-none absolute right-0 top-40 h-[380px] w-[380px] rounded-full glow-soft"
        aria-hidden="true"
      />
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeading
          title={
            <>
              One library, <span className="font-accent font-light italic text-accent-400">every mood</span>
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
                      ? "bg-accent-500 text-white"
                      : "border border-line bg-ink-800 text-muted hover:border-white/20 hover:text-paper",
                  )}
                >
                  {tab.label}
                  <span className={cn("ml-2 text-xs", isActive ? "text-white/75" : "text-muted/80")}>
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
            className="pop-in group relative flex aspect-[2/3] flex-col items-center justify-center gap-3 overflow-hidden rounded-3xl border border-dashed border-accent-500/35 bg-accent-500/[0.06] p-6 text-center transition-colors duration-300 hover:border-accent-500/70 hover:bg-accent-500/10"
            style={{ animationDelay: `${filtered.length * 70}ms` }}
          >
            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-accent-500 transition-transform duration-500 group-hover:scale-110 group-hover:-rotate-6">
              <Plus className="h-7 w-7 text-white" />
            </span>
            <p className="font-display text-lg font-extrabold text-paper">Endless more titles</p>
            <p className="text-sm leading-relaxed text-muted">
              Every source you add, in one gorgeous library.
            </p>
            <span className="mt-1 text-sm font-semibold text-accent-400">Download Cinelab →</span>
          </a>
        </div>

        <Reveal delay={120}>
          <p className="mx-auto mt-10 max-w-xl text-center text-xs leading-relaxed text-muted/70">
            Posters are official promotional one-sheets © their respective studios and
            distributors, shown for identification only. Availability depends on the community
            extensions you add.
          </p>
        </Reveal>
      </div>
    </section>
  );
}
