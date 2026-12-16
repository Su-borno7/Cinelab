import { BadgeCheck, Check, X } from "lucide-react";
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
        className="pointer-events-none absolute left-[-120px] top-1/4 h-[420px] w-[420px] rounded-full bg-[#E50914]/12 blur-[130px]"
        aria-hidden="true"
      />
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 items-center gap-14 lg:grid-cols-2">
          {/* Image side */}
          <Reveal variant="left" className="relative order-2 lg:order-1">
            <div className="group relative overflow-hidden rounded-[2rem] border border-white/10 shadow-2xl shadow-black/50">
              <img
                src="images/cinema.jpg"
                alt="A family of all ages enjoying a movie night together with Cinelab"
                className="aspect-[4/3] w-full object-cover transition-transform duration-[1.2s] ease-out group-hover:scale-105"
                loading="lazy"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-ink-950/85 via-transparent to-ink-950/10" />
              <div className="absolute bottom-4 left-4 right-4 flex flex-wrap gap-2.5">
                <span className="glass flex items-center gap-2 rounded-full px-3.5 py-2 text-xs font-semibold text-white">
                  <BadgeCheck className="h-4 w-4 text-emerald-400" /> $0 spent on subscriptions
                </span>
                <span className="glass flex items-center gap-2 rounded-full px-3.5 py-2 text-xs font-semibold text-white">
                  <BadgeCheck className="h-4 w-4 text-emerald-400" /> 0 ads served — ever
                </span>
              </div>
            </div>
            <div
              className="glass animate-float absolute -right-3 -top-5 rounded-3xl px-4 py-3 shadow-2xl shadow-black/40 sm:-right-5"
              aria-hidden="true"
            >
              <p className="font-display text-lg font-bold leading-none text-white">All ages</p>
              <p className="mt-1 text-[11px] text-zinc-400">Kids to grandparents</p>
            </div>
          </Reveal>

          {/* Copy side */}
          <div className="order-1 lg:order-2">
            <Reveal>
              <p className="text-xs font-semibold uppercase tracking-[0.28em] text-[#ff6b6b]/90">
                The Cinelab difference
              </p>
            </Reveal>
            <Reveal delay={100}>
              <h2 className="mt-4 font-display text-3xl font-bold tracking-tight text-white sm:text-[2.6rem] sm:leading-[1.12]">
                All of the cinema.{" "}
                <span className="font-accent font-normal italic text-gradient">None of the nonsense.</span>
              </h2>
            </Reveal>
            <Reveal delay={200}>
              <p className="mt-4 text-base leading-relaxed text-zinc-400 sm:text-lg">
                Streaming got complicated — five apps, five bills, endless ads. Cinelab brings
                back the simple joy of pressing play.
              </p>
            </Reveal>

            <ul className="mt-8 space-y-5">
              {benefits.map((b, i) => (
                <Reveal as="li" key={b.title} delay={i * 90}>
                  <div className="group flex gap-4">
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#E50914] to-[#E50914] shadow-md shadow-[#E50914]/30 transition-transform duration-300 group-hover:scale-110">
                      <Check className="h-4 w-4 text-white" strokeWidth={3} />
                    </span>
                    <div>
                      <h3 className="font-display text-base font-semibold text-white">{b.title}</h3>
                      <p className="mt-0.5 text-sm leading-relaxed text-zinc-400">{b.text}</p>
                    </div>
                  </div>
                </Reveal>
              ))}
            </ul>
          </div>
        </div>

        {/* Comparison */}
        <Reveal delay={120} variant="zoom">
          <div className="mt-20 overflow-hidden rounded-[1.75rem] border border-white/8 bg-white/[0.02]">
            <div className="grid grid-cols-[1.2fr_1fr_1fr] items-center gap-2 border-b border-white/8 bg-white/[0.03] px-5 py-4 text-xs font-semibold uppercase tracking-wider sm:px-8 sm:text-sm">
              <span className="text-zinc-400">Compare</span>
              <span className="text-gradient font-display normal-case tracking-normal">Cinelab</span>
              <span className="text-zinc-500">Typical streamers</span>
            </div>
            {comparison.map((row, i) => (
              <div
                key={row.label}
                className={`grid grid-cols-[1.2fr_1fr_1fr] items-center gap-2 px-5 py-3.5 text-[13px] transition-colors duration-300 hover:bg-white/[0.03] sm:px-8 sm:text-sm ${
                  i !== comparison.length - 1 ? "border-b border-white/5" : ""
                }`}
              >
                <span className="font-medium text-zinc-300">{row.label}</span>
                <span className="flex items-center gap-1.5 font-semibold text-white">
                  <Check className="h-4 w-4 shrink-0 text-emerald-400" strokeWidth={3} />
                  <span className="leading-tight">{row.cinelab}</span>
                </span>
                <span className="flex items-center gap-1.5 text-zinc-500">
                  <X className="h-4 w-4 shrink-0 text-[#ff6b6b]/70" strokeWidth={3} />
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
