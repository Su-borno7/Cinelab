import { useEffect, useState } from "react";
import { Download, Menu, X } from "lucide-react";
import { navLinks } from "../data/content";
import { cn } from "../utils/cn";

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <a href="#top" className="group flex items-center gap-2.5" aria-label="Cinelab home">
      <img
        src="cinelab-icon.png"
        alt=""
        width={36}
        height={36}
        className="h-9 w-9 rounded-[10px] ring-1 ring-white/15 transition-transform duration-300 group-hover:scale-[1.06]"
      />
      {!compact && (
        <span className="font-display text-[1.35rem] font-extrabold leading-none tracking-[-0.02em] transition-transform duration-300 group-hover:scale-[1.03]">
          <span className="text-paper">CINE</span>
          <span className="text-accent-500">LAB</span>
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
    <header className="sticky top-0 z-50">
      <div
        className={cn(
          "mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 transition-all duration-500 sm:px-6 lg:px-8",
          scrolled ? "py-2.5" : "py-4",
        )}
      >
        <div
          className={cn(
            "pointer-events-none absolute inset-x-2 -z-10 rounded-2xl border transition-all duration-500 sm:inset-x-4",
            scrolled ? "border-line bg-ink-950/90 shadow-lg shadow-black/50 backdrop-blur-md" : "border-transparent bg-transparent",
          )}
          aria-hidden="true"
        />
        <Logo />

        <nav className="hidden items-center gap-1 lg:flex" aria-label="Primary">
          {navLinks.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="rounded-full px-4 py-2 text-[13px] font-medium text-muted transition-colors duration-300 hover:bg-white/5 hover:text-paper"
            >
              {link.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2.5">
          <a
            href="https://github.com/Su-borno7/cinelab"
            target="_blank"
            rel="noreferrer"
            className="hidden rounded-full px-3 py-2 text-[13px] font-medium text-muted transition-colors hover:text-paper md:block"
          >
            GitHub
          </a>
          <a
            href="#download"
            className="hidden items-center gap-2 rounded-full bg-accent-500 px-5 py-2.5 text-sm font-semibold text-white transition-all duration-300 hover:bg-accent-400 active:scale-[0.97] sm:inline-flex"
          >
            <Download className="h-4 w-4" />
            Download
          </a>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-label={open ? "Close menu" : "Open menu"}
            className="glass inline-flex h-10 w-10 items-center justify-center rounded-full text-paper lg:hidden"
          >
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile menu */}
      <div
        className={cn(
          "mx-4 overflow-hidden rounded-2xl transition-all duration-500 lg:hidden",
          open ? "max-h-[30rem] opacity-100" : "pointer-events-none max-h-0 opacity-0",
        )}
      >
        <nav
          className="glass space-y-1 rounded-2xl bg-ink-950/90 p-3 shadow-2xl backdrop-blur-md"
          aria-label="Mobile"
        >
          {navLinks.map((link, i) => (
            <a
              key={link.href}
              href={link.href}
              onClick={() => setOpen(false)}
              style={{ transitionDelay: `${i * 40}ms` }}
              className={cn(
                "block rounded-xl px-4 py-3 text-base font-medium text-paper transition-all duration-500 hover:bg-white/5",
                open ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0",
              )}
            >
              {link.label}
            </a>
          ))}
          <a
            href="#download"
            onClick={() => setOpen(false)}
            className="mt-2 flex items-center justify-center gap-2 rounded-xl bg-accent-500 px-4 py-3.5 text-base font-semibold text-white"
          >
            <Download className="h-4 w-4" /> Download Cinelab
          </a>
        </nav>
      </div>
    </header>
  );
}
