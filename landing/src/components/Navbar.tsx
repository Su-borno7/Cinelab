import { useEffect, useState } from "react";
import { Clapperboard, Download, Menu, X } from "lucide-react";
import { navLinks } from "../data/content";
import { cn } from "../utils/cn";

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <a href="#top" className="group flex items-center gap-2.5" aria-label="Cinelab home">
      <span className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 via-fuchsia-500 to-rose-500 shadow-lg shadow-fuchsia-500/30 transition-transform duration-500 group-hover:rotate-[-8deg] group-hover:scale-105">
        <Clapperboard className="h-5 w-5 text-white" strokeWidth={2.2} />
      </span>
      {!compact && (
        <span className="font-display text-lg font-bold tracking-tight text-white">
          Cine<span className="text-gradient">lab</span>
        </span>
      )}
    </a>
  );
}

export default function Navbar() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header className="fixed inset-x-0 top-0 z-50">
      <div
        className={cn(
          "mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 transition-all duration-500 sm:px-6 lg:px-8",
          scrolled ? "py-3" : "py-5",
        )}
      >
        <div
          className={cn(
            "pointer-events-none absolute inset-x-3 top-2 -z-10 rounded-3xl border transition-all duration-500 sm:inset-x-4",
            scrolled
              ? "inset-y-1 border-white/10 bg-ink-950/70 shadow-2xl shadow-black/40 backdrop-blur-xl"
              : "inset-y-0 border-transparent bg-transparent",
          )}
          aria-hidden="true"
        />
        <Logo />

        <nav className="hidden items-center gap-1 lg:flex" aria-label="Primary">
          {navLinks.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="rounded-full px-4 py-2 text-sm font-medium text-zinc-300 transition-colors duration-300 hover:bg-white/5 hover:text-white"
            >
              {link.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2.5">
          <a
            href="https://github.com/Su-borno7/Skystream"
            target="_blank"
            rel="noreferrer"
            className="hidden rounded-full px-4 py-2 text-sm font-medium text-zinc-300 transition-colors hover:text-white md:block"
          >
            GitHub
          </a>
          <a
            href="#download"
            className="btn-sheen hidden items-center gap-2 rounded-full bg-gradient-to-r from-violet-500 via-fuchsia-500 to-rose-500 px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-fuchsia-500/25 transition-all duration-300 hover:shadow-fuchsia-500/45 hover:brightness-110 active:scale-[0.97] sm:inline-flex"
          >
            <Download className="h-4 w-4" />
            Download free
          </a>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-label={open ? "Close menu" : "Open menu"}
            className="glass inline-flex h-10 w-10 items-center justify-center rounded-full text-white lg:hidden"
          >
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile menu */}
      <div
        className={cn(
          "mx-4 overflow-hidden rounded-3xl transition-all duration-500 lg:hidden",
          open ? "max-h-[30rem] opacity-100" : "pointer-events-none max-h-0 opacity-0",
        )}
      >
        <nav
          className="glass space-y-1 rounded-3xl bg-ink-950/85 p-3 shadow-2xl shadow-black/50"
          aria-label="Mobile"
        >
          {navLinks.map((link, i) => (
            <a
              key={link.href}
              href={link.href}
              onClick={() => setOpen(false)}
              style={{ transitionDelay: `${i * 40}ms` }}
              className={cn(
                "block rounded-2xl px-4 py-3 text-base font-medium text-zinc-200 transition-all duration-500 hover:bg-white/5 hover:text-white",
                open ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0",
              )}
            >
              {link.label}
            </a>
          ))}
          <a
            href="#download"
            onClick={() => setOpen(false)}
            className="mt-2 flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-violet-500 via-fuchsia-500 to-rose-500 px-4 py-3.5 text-base font-semibold text-white"
          >
            <Download className="h-4 w-4" /> Download free
          </a>
        </nav>
      </div>
    </header>
  );
}
