import { Check, Download, Heart, Sparkles, Star, X } from "lucide-react";
import { Reveal } from "../hooks/useReveal";
import { SectionHeading } from "./Features";

const included = [
  "Every feature, unlocked",
  "Movies, series, anime & docs",
  "CloudStream-compatible extension catalog",
  "4K HDR streaming & offline downloads",
  "Subtitles in 30+ languages",
  "Android, Android TV, Windows & Linux apps",
  "Lifetime updates — always free",
];

const typicalPains = [
  "$15.99 every single month",
  "Ads unless you pay even more",
  "One locked catalogue per app",
  "Account, tracking & data profiling",
  "Surprise price hikes, yearly",
];

export default function Pricing() {
  return (
    <section id="pricing" className="relative overflow-x-hidden scroll-mt-28 py-20 sm:py-28" aria-label="Pricing">
      <div
        className="pointer-events-none absolute left-1/2 top-1/3 h-[420px] w-[760px] -translate-x-1/2 rounded-full bg-[#E50914]/12 blur-[150px]"
        aria-hidden="true"
      />
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeading
          eyebrow="Pricing"
          title={
            <>
              One plan. Everything.{" "}
              <span className="font-accent font-normal italic text-gradient">Free forever.</span>
            </>
          }
          sub="No premium tier, no feature gates, no trial that expires mid-season. Cinelab is free as in freedom — for everyone, always."
        />

        <div className="mx-auto mt-14 grid grid-cols-1 max-w-5xl items-stretch gap-5 lg:grid-cols-3">
          {/* The old way */}
          <Reveal delay={150} className="order-2 lg:order-1">
            <article className="flex h-full flex-col rounded-[1.75rem] border border-white/8 bg-white/[0.02] p-7 opacity-80">
              <h3 className="font-display text-base font-semibold text-zinc-400">Typical streamers</h3>
              <p className="mt-4 font-display text-4xl font-bold text-zinc-300">
                $191<span className="text-base font-medium text-zinc-500"> / year</span>
              </p>
              <p className="mt-1.5 text-sm text-zinc-500">…and rising, per service.</p>
              <ul className="mt-6 flex-1 space-y-3">
                {typicalPains.map((pain) => (
                  <li key={pain} className="flex items-start gap-2.5 text-sm text-zinc-500">
                    <X className="mt-0.5 h-4 w-4 shrink-0 text-[#ff6b6b]/70" strokeWidth={3} />
                    {pain}
                  </li>
                ))}
              </ul>
            </article>
          </Reveal>

          {/* Cinelab */}
          <Reveal variant="zoom" className="order-1 lg:order-2">
            <article className="relative flex h-full flex-col overflow-hidden rounded-[1.75rem] border border-[#E50914]/30 bg-gradient-to-b from-[#E50914]/20 via-ink-900 to-ink-900 p-7 shadow-2xl shadow-[#E50914]/40 lg:scale-[1.04]">
              <div
                className="animate-glow pointer-events-none absolute -top-24 left-1/2 h-48 w-72 -translate-x-1/2 rounded-full bg-[#E50914]/30 blur-[70px]"
                aria-hidden="true"
              />
              <span className="absolute right-5 top-5 flex items-center gap-1 rounded-full bg-gradient-to-r from-[#E50914] to-[#E50914] px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-white shadow-lg shadow-[#E50914]/40">
                <Sparkles className="h-3 w-3" /> Everything included
              </span>
              <h3 className="relative font-display text-base font-semibold text-white">Cinelab</h3>
              <p className="relative mt-4 font-display text-5xl font-bold text-white">
                $0<span className="text-gradient text-2xl"> forever</span>
              </p>
              <p className="relative mt-1.5 text-sm text-zinc-400">No card. No account. No catch.</p>
              <ul className="relative mt-6 flex-1 space-y-3">
                {included.map((item) => (
                  <li key={item} className="flex items-start gap-2.5 text-sm text-zinc-200">
                    <span className="mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-emerald-400/15">
                      <Check className="h-3 w-3 text-emerald-400" strokeWidth={3.5} />
                    </span>
                    {item}
                  </li>
                ))}
              </ul>
              <a
                href="#download"
                className="btn-sheen relative mt-8 inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#E50914] via-[#E50914] to-[#E50914] px-6 py-3.5 text-sm font-semibold text-white shadow-xl shadow-[#E50914]/30 transition-all duration-300 hover:scale-[1.02] hover:shadow-[#E50914]/50 active:scale-[0.98]"
              >
                <Download className="h-4 w-4" /> Download Cinelab free
              </a>
            </article>
          </Reveal>

          {/* Support */}
          <Reveal delay={250} className="order-3">
            <article className="flex h-full flex-col rounded-[1.75rem] border border-white/8 bg-white/[0.02] p-7">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-[#E50914] to-amber-500 shadow-lg shadow-[#E50914]/25">
                <Heart className="h-5 w-5 fill-white text-white" />
              </span>
              <h3 className="mt-4 font-display text-base font-semibold text-white">Support open source</h3>
              <p className="mt-2 flex-1 text-sm leading-relaxed text-zinc-400">
                Cinelab is built in the open by volunteers. A GitHub star, a kind review or a
                small donation keeps the projectors running — entirely optional, forever
                appreciated.
              </p>
              <a
                href="https://github.com/Su-borno7/Cinelab"
                target="_blank"
                rel="noreferrer"
                className="glass mt-6 inline-flex items-center justify-center gap-2 rounded-full px-6 py-3 text-sm font-semibold text-white transition-all duration-300 hover:bg-white/10 active:scale-[0.98]"
              >
                <Star className="h-4 w-4 text-amber-400" /> Star on GitHub
              </a>
            </article>
          </Reveal>
        </div>

        <Reveal delay={150}>
          <p className="mt-10 text-center text-sm text-zinc-500">
            The average household juggles 4 paid subscriptions. With Cinelab, that bill becomes{" "}
            <span className="font-semibold text-white">$0</span> — popcorn money, saved.
          </p>
        </Reveal>
      </div>
    </section>
  );
}
