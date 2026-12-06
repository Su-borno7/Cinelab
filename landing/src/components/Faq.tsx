import { useState } from "react";
import { ArrowUpRight, MessageCircle, Plus } from "lucide-react";
import { Reveal } from "../hooks/useReveal";
import { faqs } from "../data/content";
import { cn } from "../utils/cn";

function FaqItem({
  q,
  a,
  open,
  onToggle,
  index,
}: {
  q: string;
  a: string;
  open: boolean;
  onToggle: () => void;
  index: number;
}) {
  return (
    <div
      className={cn(
        "overflow-hidden rounded-3xl border transition-colors duration-500",
        open ? "border-fuchsia-400/30 bg-white/[0.04]" : "border-white/8 bg-white/[0.02] hover:bg-white/[0.04]",
      )}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={`faq-panel-${index}`}
        className="flex w-full items-center justify-between gap-4 px-6 py-5 text-left"
      >
        <span className="font-display text-base font-semibold text-white sm:text-lg">{q}</span>
        <span
          className={cn(
            "flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/10 transition-all duration-500",
            open ? "rotate-45 bg-gradient-to-br from-violet-500 to-rose-500 text-white" : "text-zinc-300",
          )}
        >
          <Plus className="h-4 w-4" />
        </span>
      </button>
      <div
        id={`faq-panel-${index}`}
        className={cn(
          "grid transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]",
          open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
      >
        <div className="overflow-hidden">
          <p className="px-6 pb-6 leading-relaxed text-zinc-400">{a}</p>
        </div>
      </div>
    </div>
  );
}

export default function Faq() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <section id="faq" className="relative scroll-mt-28 py-20 sm:py-28" aria-label="Frequently asked questions">
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid gap-12 lg:grid-cols-[1fr_1.4fr] lg:gap-16">
          <div>
            <Reveal>
              <p className="text-xs font-semibold uppercase tracking-[0.28em] text-fuchsia-300/90">Good to know</p>
            </Reveal>
            <Reveal delay={100}>
              <h2 className="mt-4 font-display text-3xl font-bold tracking-tight text-white sm:text-[2.6rem] sm:leading-[1.12]">
                Questions,{" "}
                <span className="font-accent font-normal italic text-gradient">answered honestly</span>
              </h2>
            </Reveal>
            <Reveal delay={200}>
              <p className="mt-4 max-w-md leading-relaxed text-zinc-400 sm:text-lg">
                “Free” deserves a few questions. Here are the ones everyone asks before their
                first movie night.
              </p>
            </Reveal>
            <Reveal delay={300}>
              <a
                href="https://github.com/Su-borno7/Skystream"
                target="_blank"
                rel="noreferrer"
                className="card-glow group mt-8 flex items-center gap-4 rounded-3xl border border-white/8 bg-white/[0.03] p-5"
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-500 shadow-lg shadow-violet-500/30">
                  <MessageCircle className="h-5 w-5 text-white" />
                </span>
                <span className="flex-1">
                  <span className="block font-display text-sm font-semibold text-white">Still curious?</span>
                  <span className="block text-sm text-zinc-400">
                    Ask the community on GitHub — answers usually land within a day.
                  </span>
                </span>
                <ArrowUpRight className="h-5 w-5 shrink-0 text-zinc-400 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-white" />
              </a>
            </Reveal>
          </div>

          <div className="space-y-3.5">
            {faqs.map((faq, i) => (
              <Reveal key={faq.q} delay={i * 70}>
                <FaqItem
                  q={faq.q}
                  a={faq.a}
                  index={i}
                  open={openIndex === i}
                  onToggle={() => setOpenIndex(openIndex === i ? null : i)}
                />
              </Reveal>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
