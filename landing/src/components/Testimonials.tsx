import { Quote, Star } from "lucide-react";
import { Reveal } from "../hooks/useReveal";
import { SectionHeading } from "./Features";
import { testimonials } from "../data/content";
import { cn } from "../utils/cn";

function Stars() {
  return (
    <span className="flex items-center gap-0.5" role="img" aria-label="5 out of 5 stars">
      {Array.from({ length: 5 }).map((_, i) => (
        <Star key={i} className="h-4 w-4 fill-white text-accent-400" />
      ))}
    </span>
  );
}

export default function Testimonials() {
  return (
    <section id="reviews" className="relative overflow-x-hidden scroll-mt-28 py-20 sm:py-28" aria-label="User reviews">
      <div
        className="pointer-events-none absolute left-1/2 top-24 h-[360px] w-[720px] -translate-x-1/2 rounded-full glow-soft"
        aria-hidden="true"
      />
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeading
          title={
            <>
              Viewers of every age,{" "}
              <span className="font-accent font-light italic text-accent-400">one verdict</span>
            </>
          }
          sub="Six illustrative stories from the viewers Cinelab is built for — we don't invent voices of real Cinelab users."
        />

        <div className="mt-14 columns-1 gap-5 md:columns-2 lg:columns-3">
          {testimonials.map((t, i) => (
            <Reveal key={t.name} delay={(i % 3) * 110} className="break-inside-avoid">
              <figure className="card-glow mb-5 flex break-inside-avoid flex-col rounded-2xl border border-line bg-ink-800 p-7">
                <div className="flex items-center justify-between">
                  <Stars />
                  <Quote className="h-5 w-5 text-accent-400/40" aria-hidden="true" />
                </div>
                <blockquote className="mt-4 flex-1 leading-relaxed text-paper/90">
                  “{t.quote}”
                </blockquote>
                <figcaption className="mt-6 flex items-center gap-3 border-t border-line/70 pt-5">
                  <span
                    className={cn(
                      "flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-sm font-semibold text-white",
                      t.hue,
                    )}
                    aria-hidden="true"
                  >
                    {t.initials}
                  </span>
                  <span>
                    <span className="block font-display text-sm font-extrabold text-paper">{t.name}</span>
                    <span className="block text-xs text-muted">{t.role}</span>
                  </span>
                </figcaption>
              </figure>
            </Reveal>
          ))}
        </div>
        <p className="mx-auto mt-8 max-w-md text-center text-xs leading-relaxed text-muted/70">
          Illustrative placeholders, not quotes from real users — Cinelab is a new project,
          and real reviews will replace these as the community grows.
        </p>
      </div>
    </section>
  );
}
