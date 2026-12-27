import { Check, X } from "lucide-react";
import { Reveal } from "../hooks/useReveal";

const benefits = [
  {
    title: "No sign-up walls",
    text: "Open the app and press play. No email, no password, no 'verify your account' detours.",
  },
  {
    title: "No interruptions",
    text: "Zero pre-rolls, zero mid-rolls, zero pop-ups. The story never stops for an advert.",
  },
  {
    title: "No monthly bill",
    text: "Families save roughly $190 a year compared with a typical streaming subscription.",
  },
  {
    title: "Your data stays yours",
    text: "No telemetry, no profiling, no selling viewing habits. Open code anyone can audit.",
  },
  {
    title: "Made for every generation",
    text: "A calm, readable interface the whole family can share — from grandparents to first-time viewers.",
  },
];

const comparison: { label: string; cinelab: string; other: string; good: boolean }[] = [
  { label: "Monthly cost", cinelab: "$0 — free forever", other: "$15.99 / month", good: true },
  { label: "Ads & pop-ups", cinelab: "None, ever", other: "On most plans", good: true },
  { label: "Account required", cinelab: "Never", other: "Always", good: true },
  { label: "Tracking & telemetry", cinelab: "Zero", other: "Extensive", good: true },
  { label: "Content sources", cinelab: "Extensions galore", other: "One fixed catalogue", good: true },
  { label: "Offline downloads", cinelab: "Included", other: "Premium tiers only", good: true },
];

export default function Benefits() {
  return (
    <section id="why" className="relative overflow-x-hidden scroll-mt-28 py-20 sm:py-28" aria-label="Why choose Cinelab">
      <div
        className="pointer-events-none absolute left-[-120px] top-1/4 h-[420px] w-[420px] rounded-full glow-soft"
        aria-hidden="true"
      />
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 items-center gap-14 lg:grid-cols-2">
          {/* Image side */}
          <Reveal variant="left" className="relative order-2 lg:order-1">
            <figure className="group relative overflow-hidden rounded-2xl border border-line shadow-2xl shadow-black/60">
              <img
                src="images/cinema.jpg"
                alt="A family of all ages enjoying a movie night together with Cinelab"
                className="aspect-[4/3] w-full object-cover transition-transform duration-[1.2s] ease-out group-hover:scale-105"
                loading="lazy"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-ink-950/85 via-transparent to-ink-950/10" />
              <figcaption className="tc absolute bottom-4 left-5 text-[10px] uppercase text-paper/70">
                Reel 04 · family screening
              </figcaption>
            </figure>
          </Reveal>

          {/* Copy side */}
          <div className="order-1 lg:order-2">
            <Reveal>
              <p className="tc text-[11px] font-medium uppercase text-accent-400">
                The Cinelab difference
              </p>
            </Reveal>
            <Reveal delay={100}>
              <h2 className="mt-4 font-display text-3xl font-extrabold leading-[1.1] tracking-tight text-paper sm:text-[2.6rem]">
                All of the cinema.{" "}
                <span className="font-accent font-light italic text-accent-400">None of the nonsense.</span>
              </h2>
            </Reveal>
            <Reveal delay={200}>
              <p className="mt-4 text-base leading-relaxed text-muted sm:text-lg">
                Streaming got complicated — five apps, five bills, endless ads. Cinelab brings
                back the simple joy of pressing play.
              </p>
            </Reveal>

            <ul className="mt-8 space-y-5">
              {benefits.map((b, i) => (
                <Reveal as="li" key={b.title} delay={i * 90}>
                  <div className="group flex gap-4">
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent-500 transition-transform duration-300 group-hover:scale-110">
                      <Check className="h-4 w-4 text-white" strokeWidth={3} />
                    </span>
                    <div>
                      <h3 className="font-display text-base font-extrabold text-paper">{b.title}</h3>
                      <p className="mt-0.5 text-sm leading-relaxed text-muted">{b.text}</p>
                    </div>
                  </div>
                </Reveal>
              ))}
            </ul>
          </div>
        </div>

        {/* Comparison */}
        <Reveal delay={120} variant="zoom">
          <div className="mt-20 overflow-hidden rounded-[1.75rem] border border-line bg-ink-900/60">
            <div className="grid grid-cols-[1.2fr_1fr_1fr] items-center gap-2 border-b border-line bg-ink-800 px-5 py-4 text-xs font-semibold uppercase tracking-wider sm:px-8 sm:text-sm">
              <span className="tc text-[10px] font-medium uppercase text-muted">Compare</span>
              <span className="font-display text-base normal-case tracking-normal text-accent-400">Cinelab</span>
              <span className="tc text-[10px] font-medium uppercase text-muted/80">Typical streamers</span>
            </div>
            {comparison.map((row, i) => (
              <div
                key={row.label}
                className={`grid grid-cols-[1.2fr_1fr_1fr] items-center gap-2 px-5 py-3.5 text-[13px] transition-colors duration-300 hover:bg-white/[0.02] sm:px-8 sm:text-sm ${
                  i !== comparison.length - 1 ? "border-b border-white/5" : ""
                }`}
              >
                <span className="font-medium text-paper/90">{row.label}</span>
                <span className="flex items-center gap-1.5 font-semibold text-paper">
                  <Check className="h-4 w-4 shrink-0 text-accent-400" strokeWidth={3} />
                  <span className="leading-tight">{row.cinelab}</span>
                </span>
                <span className="flex items-center gap-1.5 text-muted/80">
                  <X className="h-4 w-4 shrink-0 text-muted/70" strokeWidth={3} />
                  <span className="leading-tight">{row.other}</span>
                </span>
              </div>
            ))}
          </div>
        </Reveal>
      </div>
    </section>
  );
}
