import { useRef } from "react";
import { Check, Code2, Download } from "lucide-react";
import { Reveal, CountUp } from "../hooks/useReveal";
import DesktopMockup from "./DesktopMockup";
import { posters, stats } from "../data/content";

const byId = (id: string) => posters.find((p) => p.id === id)!;
const sheet = [
  "oppenheimer", "breaking-bad", "stranger-things", "one-piece",
  "gladiator-ii", "wednesday", "demon-slayer", "sinners",
  "jujutsu-kaisen", "pathaan", "kgf-chapter-2", "f1",
].map(byId);

export default function Hero() {
  const sectionRef = useRef<HTMLElement>(null);

  const handleMouse = (e: React.MouseEvent) => {
    const el = sectionRef.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const rect = el.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width - 0.5;
    const y = (e.clientY - rect.top) / rect.height - 0.5;
    el.style.setProperty("--px", x.toFixed(3));
    el.style.setProperty("--py", y.toFixed(3));
  };

  return (
    <section
      id="top"
      ref={sectionRef}
      onMouseMove={handleMouse}
      className="grain relative overflow-hidden pb-16 pt-10 sm:pt-14 lg:pb-24 lg:pt-16"
      aria-label="Cinelab introduction"
    >
      {/* ambient background: projector beam + cinema-red ambience */}
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <div className="beam absolute -right-8 top-16 hidden h-[560px] w-[720px] lg:block" />
        <div className="glow-soft absolute -top-44 left-1/2 h-[540px] w-[860px] -translate-x-1/2 rounded-full" />
        <div className="absolute inset-0 opacity-60" style={{
          background:
            "radial-gradient(560px circle at calc(56% + var(--px, 0) * 180px) calc(38% + var(--py, 0) * 140px), rgba(229,9,20,0.14), transparent 65%)",
        }} />
        <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-ink-950 to-transparent" />
      </div>

      <div className="relative mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 items-center gap-14 lg:grid-cols-2 lg:gap-12">
          {/* Copy */}
          <div className="max-w-xl">
            <Reveal>
              <h1 className="mt-6 font-display text-[3.1rem] font-extrabold leading-[0.98] tracking-[-0.03em] text-paper sm:text-6xl lg:text-[4.4rem]">
                Cinema,
                <br />
                <span className="font-accent font-light italic text-accent-400">minus the crowd.</span>
              </h1>
            </Reveal>

            <Reveal delay={200}>
              <p className="mt-6 max-w-md text-lg leading-relaxed text-muted">
                Cinelab is the free, open-source media centre for PC and phone — Windows, Linux
                &amp; Android, ready to download today. Add community extensions once and your films,
                series and anime play beautifully,{" "}
                <span className="font-medium text-paper">everywhere.</span>
              </p>
            </Reveal>

            <Reveal delay={300}>
              <div className="mt-9 flex flex-wrap items-center gap-4">
                <a
                  href="#download"
                  className="group inline-flex items-center gap-2.5 rounded-full bg-accent-500 px-7 py-3.5 text-base font-semibold text-white transition-all duration-300 hover:bg-accent-400 active:scale-[0.98]"
                >
                  <Download className="h-5 w-5" />
                  Download Cinelab
                </a>
                <a
                  href="https://github.com/Su-borno7/Cinelab"
                  target="_blank"
                  rel="noreferrer"
                  className="group inline-flex items-center gap-2.5 rounded-full border border-line px-6 py-3.5 text-base font-semibold text-paper transition-all duration-300 hover:border-accent-500/60 hover:text-accent-400 active:scale-[0.98]"
                >
                  <Code2 className="h-5 w-5" />
                  View on GitHub
                </a>
              </div>
            </Reveal>

            <Reveal delay={400}>
              <ul className="tc mt-8 flex flex-wrap gap-x-5 gap-y-2 text-[11px] font-medium uppercase text-muted">
                {["No account", "No subscription", "No ads", "GPL-3.0"].map((chip) => (
                  <li key={chip} className="flex items-center gap-1.5">
                    <Check className="h-3.5 w-3.5 text-accent-400" strokeWidth={3} /> {chip}
                  </li>
                ))}
              </ul>
            </Reveal>
          </div>

          {/* Visual: projector beam + contact sheet behind the phone */}
          <Reveal variant="zoom" delay={220} className="relative">
            <div
              className="relative transition-transform duration-300 ease-out"
              style={{
                transform:
                  "perspective(1200px) rotateY(calc(var(--px, 0) * 5deg)) rotateX(calc(var(--py, 0) * -5deg))",
              }}
            >
              {/* contact sheet backdrop */}
              <div
                className="pointer-events-none absolute -right-6 top-8 hidden select-none opacity-70 md:block lg:-right-10"
                aria-hidden="true"
                style={{ WebkitMaskImage: "radial-gradient(closest-side, black 62%, transparent 100%)", maskImage: "radial-gradient(closest-side, black 62%, transparent 100%)" }}
              >
                <p className="tc mb-1.5 text-right text-[9px] uppercase text-muted/80">Contact sheet · Reel 01</p>
                <div className="grid grid-cols-4 gap-1.5">
                  {sheet.map((poster, i) => (
                    <figure key={poster.id} className="relative">
                      <img
                        src={poster.img}
                        alt=""
                        loading="lazy"
                        className="aspect-[2/3] w-24 rounded-sm border border-line object-cover xl:w-28"
                      />
                      <figcaption className="tc absolute bottom-1 left-1 rounded-sm bg-black/70 px-1 text-[8px] text-paper/85">
                        {String(i + 1).padStart(2, "0")}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              </div>

              <DesktopMockup className="max-w-[500px] lg:max-w-[540px]" />
            </div>
          </Reveal>
        </div>

        {/* sprocket divider */}
        <div className="sprocket mt-16 lg:mt-20" aria-hidden="true" />

        {/* Stats band */}
        <Reveal delay={150}>
          <dl className="mt-8 grid grid-cols-2 gap-8 pb-2 lg:grid-cols-4">
            {stats.map((s) => (
              <div key={s.label} className="lg:border-l lg:border-line lg:pl-6 lg:first:border-0 lg:first:pl-0">
                <dd className="font-display text-3xl font-extrabold text-paper sm:text-4xl">
                  <CountUp value={s.value} decimals={s.decimals} />
                  <span className="text-accent-400">{s.suffix}</span>
                </dd>
                <dt className="mt-1.5 text-sm text-muted">{s.label}</dt>
              </div>
            ))}
          </dl>
        </Reveal>
      </div>
    </section>
  );
}
