import {
  Code2,
  Heart,
  Languages,
  Monitor,
  Puzzle,
  ShieldCheck,
  Smartphone,
  Star,
} from "lucide-react";
import { Reveal } from "../hooks/useReveal";
import { darkPosters } from "../data/content";

const ecosystem = [
  { icon: Code2, label: "Open source on GitHub" },
  { icon: Puzzle, label: "Community extension ecosystem" },
  { icon: Smartphone, label: "Android (in development)" },
  { icon: Monitor, label: "Windows & Linux" },
  { icon: Languages, label: "Bangla · English · Hindi hubs" },
  { icon: ShieldCheck, label: "Privacy-first, zero telemetry" },
  { icon: Heart, label: "Community built" },
  { icon: Star, label: "Star us on GitHub" },
];

function PosterCard({ img, title, rating }: { img: string; title: string; rating: number }) {
  return (
    <article className="group relative w-36 shrink-0 overflow-hidden rounded-xl border border-line sm:w-44">
      <img
        src={img}
        alt={`${title} poster art`}
        className="aspect-[2/3] w-full object-cover transition-transform duration-700 group-hover:scale-110"
        loading="lazy"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-transparent opacity-80 transition-opacity duration-500 group-hover:opacity-100" />
      <span className="tc absolute right-2 top-2 flex items-center gap-1 rounded-sm border border-white/15 bg-black/65 px-1.5 py-0.5 text-[9px] font-semibold text-paper">
        <Star className="h-2.5 w-2.5 fill-white text-accent-400" />
        {rating.toFixed(1)}
      </span>
      <p className="absolute inset-x-2.5 bottom-2 truncate font-display text-[13px] font-extrabold text-paper">
        {title}
      </p>
    </article>
  );
}

export default function SocialProof() {
  const rowA = darkPosters;
  const rowB = [...darkPosters].reverse();

  return (
    <section className="relative overflow-x-hidden py-16 sm:py-20" aria-label="Social proof">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <p className="flex items-center justify-center gap-3">
            <span className="h-px w-8 bg-line" aria-hidden="true" />
            <span className="tc text-[11px] text-muted">powered by an open ecosystem</span>
            <span className="h-px w-8 bg-line" aria-hidden="true" />
          </p>
        </Reveal>
      </div>

      {/* ecosystem marquee */}
      <Reveal delay={120}>
        <div className="marquee-mask marquee-paused mt-8 overflow-hidden" aria-hidden="true">
          <div className="marquee-track animate-marquee flex w-max gap-3 pr-3">
            {[...ecosystem, ...ecosystem].map((item, i) => (
              <span
                key={`${item.label}-${i}`}
                className="flex shrink-0 items-center gap-2.5 rounded-full border border-line bg-ink-800 px-5 py-3 text-sm font-medium text-paper/90"
              >
                <item.icon className="h-4 w-4 text-accent-400" strokeWidth={1.8} />
                {item.label}
              </span>
            ))}
          </div>
        </div>
      </Reveal>

      {/* poster rail */}
      <div className="mt-16 sm:mt-20">
        <Reveal className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-end justify-between gap-6">
            <div>
              <h2 className="mt-3 font-display text-3xl font-extrabold leading-[1.08] tracking-tight text-paper sm:text-4xl">
                Fresh off the <span className="font-accent font-light italic text-accent-400">contact sheet</span>
              </h2>
            </div>
            <p className="max-w-sm text-sm leading-relaxed text-muted">
              Official posters, shown for identification only — what you'll find inside Cinelab
              depends on the community sources you choose to add.
            </p>
          </div>
        </Reveal>

        <Reveal delay={150} variant="zoom">
          <div className="marquee-mask marquee-paused mt-9 space-y-3 overflow-hidden" aria-hidden="true">
            <div className="marquee-track animate-marquee-slow flex w-max gap-3 pr-3">
              {[...rowA, ...rowA].map((p, i) => (
                <PosterCard key={`a-${p.id}-${i}`} img={p.img} title={p.title} rating={p.rating} />
              ))}
            </div>
            <div className="marquee-track animate-marquee-reverse flex w-max gap-3 pr-3">
              {[...rowB, ...rowB].map((p, i) => (
                <PosterCard key={`b-${p.id}-${i}`} img={p.img} title={p.title} rating={p.rating} />
              ))}
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
