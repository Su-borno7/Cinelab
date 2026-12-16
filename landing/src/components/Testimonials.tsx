import { Quote, Star } from "lucide-react";
import { Reveal } from "../hooks/useReveal";
import { SectionHeading } from "./Features";
import { testimonials } from "../data/content";
import { cn } from "../utils/cn";

function Stars() {
  return (
    <span className="flex items-center gap-0.5" role="img" aria-label="5 out of 5 stars">
      {Array.from({ length: 5 }).map((_, i) => (
        <Star key={i} className="h-4 w-4 fill-amber-400 text-amber-400" />
      ))}
    </span>
  );
}

export default function Testimonials() {
  return (
    <section id="reviews" className="relative overflow-x-hidden scroll-mt-28 py-20 sm:py-28" aria-label="User reviews">
      <div
        className="pointer-events-none absolute left-1/2 top-24 h-[360px] w-[720px] -translate-x-1/2 rounded-full bg-[#E50914]/10 blur-[140px]"
        aria-hidden="true"
      />
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeading
          eyebrow="Illustrative reviews"
          title={
            <>
              Viewers of every age,{" "}
              <span className="font-accent font-normal italic text-gradient">one verdict</span>
            </>
          }
          sub="Six illustrative stories from the viewers Cinelab is built for — we don't invent voices of real Cinelab users."
        />

        <div className="mt-14 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {testimonials.map((t, i) => (
            <Reveal key={t.name} delay={(i % 3) * 110}>
              <figure className="card-glow flex h-full flex-col rounded-[1.75rem] border border-white/8 bg-white/[0.03] p-7">
                <div className="flex items-center justify-between">
                  <Stars />
                  <Quote className="h-5 w-5 text-[#ff6b6b]/40" aria-hidden="true" />
                </div>
                <blockquote className="mt-4 flex-1 leading-relaxed text-zinc-300">
                  “{t.quote}”
                </blockquote>
                <figcaption className="mt-6 flex items-center gap-3 border-t border-white/5 pt-5">
                  <span
                    className={cn(
                      "flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-sm font-bold text-white",
                      t.hue,
                    )}
                    aria-hidden="true"
                  >
                    {t.initials}
                  </span>
                  <span>
                    <span className="block font-display text-sm font-semibold text-white">{t.name}</span>
                    <span className="block text-xs text-zinc-500">{t.role}</span>
                  </span>
                </figcaption>
              </figure>
            </Reveal>
          ))}
        </div>
        <p className="mx-auto mt-8 max-w-md text-center text-xs leading-relaxed text-zinc-600">
          Illustrative placeholders, not quotes from real users — Cinelab is a new project,
          and real reviews will replace these as the community grows.
        </p>
      </div>
    </section>
  );
}
