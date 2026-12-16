import { ArrowUp, Code2, Heart, Rss, Star } from "lucide-react";
import { Logo } from "./Navbar";

const columns = [
  {
    title: "Product",
    links: [
      { label: "Features", href: "#features" },
      { label: "Showcase", href: "#showcase" },
      { label: "Why Cinelab", href: "#why" },
      { label: "Pricing", href: "#pricing" },
      { label: "Download", href: "#download" },
    ],
  },
  {
    title: "Resources",
    links: [
      { label: "GitHub repository", href: "https://github.com/Su-borno7/Cinelab" },
      { label: "Latest releases", href: "https://github.com/Su-borno7/Cinelab/releases" },
      { label: "Extension guide", href: "#features" },
      { label: "FAQ", href: "#faq" },
    ],
  },
  {
    title: "Community",
    links: [
      { label: "Contributors", href: "https://github.com/Su-borno7/Cinelab" },
      { label: "Report an issue", href: "https://github.com/Su-borno7/Cinelab/issues" },
      { label: "Request a feature", href: "https://github.com/Su-borno7/Cinelab/issues/new" },
      { label: "Reviews", href: "#reviews" },
    ],
  },
];

const socials = [
  { icon: Code2, label: "Cinelab source code on GitHub", href: "https://github.com/Su-borno7/Cinelab" },
  { icon: Rss, label: "Release feed", href: "https://github.com/Su-borno7/Cinelab/releases" },
  { icon: Star, label: "Star Cinelab on GitHub", href: "https://github.com/Su-borno7/Cinelab" },
];

export default function Footer() {
  return (
    <footer className="relative overflow-x-hidden border-t border-white/5 bg-ink-950" aria-label="Footer">
      <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-[1.3fr_2fr]">
          <div>
            <Logo />
            <p className="mt-5 max-w-xs leading-relaxed text-zinc-400">
              Every story, projected. A free, open-source cinema for movies, series and anime —
              no account, no subscription, no ads.
            </p>
            <div className="mt-6 flex gap-2.5">
              {socials.map((s) => (
                <a
                  key={s.label}
                  href={s.href}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={s.label}
                  className="glass flex h-10 w-10 items-center justify-center rounded-full text-zinc-300 transition-all duration-300 hover:-translate-y-0.5 hover:bg-white/10 hover:text-white"
                >
                  <s.icon className="h-4.5 w-4.5" />
                </a>
              ))}
            </div>
          </div>

          <nav className="grid grid-cols-2 gap-10 sm:grid-cols-3" aria-label="Footer navigation">
            {columns.map((col) => (
              <div key={col.title}>
                <h3 className="text-xs font-semibold uppercase tracking-[0.2em] text-zinc-500">
                  {col.title}
                </h3>
                <ul className="mt-4 space-y-3">
                  {col.links.map((link) => (
                    <li key={link.label}>
                      <a
                        href={link.href}
                        className="text-sm text-zinc-400 transition-colors duration-300 hover:text-white"
                      >
                        {link.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>

        <div className="mt-14 rounded-3xl border border-white/5 bg-white/[0.02] p-5">
          <p className="text-xs leading-relaxed text-zinc-600">
            Cinelab is free, open-source media-player software. It ships with no content
            sources and does not host, store or distribute any media; any sources you add are
            third-party community extensions that you install at your own discretion. Poster
            on this page are official promotional one-sheets © their respective studios and
            distributors, shown for identification only — Cinelab is not affiliated with any
            studio or rightsholder. Ratings shown are approximate audience scores; testimonials
            are illustrative placeholders.
          </p>
        </div>

        <div className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-white/5 pt-8">
          <p className="text-sm text-zinc-500">
            © {new Date().getFullYear()} Cinelab contributors. Released as open source.
          </p>
          <p className="flex items-center gap-1.5 text-sm text-zinc-500">
            Made with <Heart className="h-4 w-4 fill-[#E50914] text-[#ff6b6b]" aria-hidden="true" /> by
            viewers, for viewers
          </p>
          <a
            href="#top"
            className="glass group flex items-center gap-2 rounded-full py-2 pl-4 pr-2 text-sm font-medium text-zinc-300 transition-all duration-300 hover:bg-white/10 hover:text-white"
          >
            Back to top
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/10 transition-transform duration-300 group-hover:-translate-y-0.5">
              <ArrowUp className="h-3.5 w-3.5" />
            </span>
          </a>
        </div>
      </div>
    </footer>
  );
}
