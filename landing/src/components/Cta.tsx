import { useEffect, useState } from "react";
import {
  AppWindow,
  BadgeCheck,
  Clapperboard,
  Download,
  Hourglass,
  ListPlus,
  MonitorDown,
  Play,
  ShieldCheck,
  Smartphone,
  Star,
  Terminal,
  Wifi,
} from "lucide-react";
import { Reveal } from "../hooks/useReveal";

// Fallbacks for the desktop cards when the unauthenticated releases API is
// unreachable/rate-limited: pinned direct downloads of the latest desktop
// release, never the releases page. Bump these pins when desktop-v releases
// advance (the live API path already resolves the newest assets when it
// works, so this only affects the offline fallback).
const DESKTOP_WINDOWS_URL =
  "https://github.com/Su-borno7/Cinelab/releases/download/desktop-v1.0.50/Cinelab-1.0.50-win-x64.exe";
const DESKTOP_LINUX_URL =
  "https://github.com/Su-borno7/Cinelab/releases/download/desktop-v1.0.50/Cinelab-1.0.50-linux-x86_64.AppImage";
const RELEASES_API = "https://api.github.com/repos/Su-borno7/Cinelab/releases?per_page=15";

type LiveAsset = { v?: string; size?: string; url?: string };

function useReleases() {
  const [live, setLive] = useState<{ windows?: LiveAsset; linux?: LiveAsset }>({});
  useEffect(() => {
    let cancelled = false;
    fetch(RELEASES_API, { headers: { Accept: "application/vnd.github+json" } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`releases: ${r.status}`))))
      .then((rels) => {
        if (cancelled || !Array.isArray(rels)) return;
        const find = (prefix: string) =>
          rels.find((r) => !r.prerelease && typeof r.tag_name === "string" && r.tag_name.startsWith(prefix));
        const desktopRel = find("desktop-v");
        const fmt = (b?: number) => (typeof b === "number" ? `${(b / 1048576).toFixed(1)} MB` : undefined);
        const pick = (rel: { assets?: { name?: string; browser_download_url?: string; size?: number }[] } | undefined, ext: string) =>
          (rel?.assets || []).find((a) => String(a?.name || "").toLowerCase().endsWith(ext));
        const exe = pick(desktopRel, ".exe");
        const appImage = pick(desktopRel, ".appimage");
        const ver = (tag?: string, prefix?: string) =>
          typeof tag === "string" && prefix && tag.startsWith(prefix) ? tag.slice(prefix.length) : undefined;
        setLive({
          windows: exe ? { v: ver(desktopRel!.tag_name, "desktop-v"), size: fmt(exe.size), url: exe.browser_download_url } : undefined,
          linux: appImage ? { v: ver(desktopRel!.tag_name, "desktop-v"), size: fmt(appImage.size), url: appImage.browser_download_url } : undefined,
        });
      })
      .catch(() => undefined); // fall back to releases-page links
    return () => {
      cancelled = true;
    };
  }, []);
  return live;
}

const platforms = [
  {
    icon: Smartphone,
    name: "Android",
    badge: "In development",
    desc: "The Android app is being rebuilt and will be available soon. We kindly ask for your cooperation and patience — the Windows & Linux builds are ready today.",
    fallback: "Coming soon",
    href: null as string | null,
    cta: "Coming soon",
    primary: false,
    soon: true,
  },
  {
    icon: AppWindow,
    name: "Windows",
    badge: "For your computer",
    desc: "One-click installer for Windows 10/11 (x64) with everything bundled — zero setup.",
    fallback: "NSIS · x64",
    href: DESKTOP_WINDOWS_URL,
    cta: "Download for Windows",
    primary: true,
    soon: false,
  },
  {
    icon: Terminal,
    name: "Linux",
    badge: "Power user's pick",
    desc: "Portable AppImage for x86_64 — works on any modern distro. chmod +x and it runs.",
    fallback: "AppImage · x86_64",
    href: DESKTOP_LINUX_URL,
    cta: "Download for Linux",
    primary: false,
    soon: false,
  },
];

// The same four promises the app makes on launch screens and store listings.
const glancePoints = [
  { icon: BadgeCheck, label: "Free & open source" },
  { icon: Clapperboard, label: "Community extensions (CloudStream-compatible)" },
  { icon: Wifi, label: "Download & watch offline" },
  { icon: ShieldCheck, label: "No account — ever" },
];

const steps = [
  {
    icon: Download,
    title: "1. Get the build",
    desc: "Pick Windows or Linux below and install it — nothing else is required. The Android version (phones & TV) is in development and will be available soon.",
  },
  {
    icon: ListPlus,
    title: "2. Add an extension repo",
    desc: "Extensions → Add repository → paste a community .cs3 repo URL. Everything is opt-in.",
  },
  {
    icon: Play,
    title: "3. Press play",
    desc: "Pick a provider and press play. Subtitles, resume and downloads included.",
  },
];

export default function Cta() {
  const live = useReleases();
  const metaFor = (p: (typeof platforms)[number]) => {
    if (p.soon) return { soon: true, href: null as string | null, detail: "Coming soon" };
    const l = p.name === "Windows" ? live.windows : live.linux;
    return {
      soon: false,
      href: l?.url ?? p.href,
      detail: l ? `${l.v ? `v${l.v} · ` : ""}${l.size ?? p.fallback}` : p.fallback,
    };
  };
  return (
    <section id="download" className="relative overflow-x-hidden scroll-mt-28 py-20 sm:py-28" aria-label="Download Cinelab">
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal variant="zoom">
          <div className="grain relative overflow-hidden rounded-[2.5rem] border border-line bg-ink-900 px-6 py-14 sm:px-10 sm:py-16 lg:px-16">
            {/* ambience */}
            <div className="pointer-events-none absolute inset-0" aria-hidden="true">
              <div className="animate-glow absolute -top-32 left-1/4 h-72 w-96 rounded-full glow-soft" />
              <div className="absolute -bottom-32 right-1/4 h-72 w-96 rounded-full glow-soft" />
            </div>

            {/* ── app at a glance — the same Android wordmark artwork ── */}
            <div className="relative mx-auto flex max-w-4xl flex-col items-center gap-7 text-center sm:flex-row sm:gap-10 sm:text-left">
              <img
                src="cinelab-banner.png"
                alt="The Cinelab logo — a flat red ring-segment C beside the CINELAB wordmark, the same artwork used in the Android app"
                width={1280}
                height={360}
                className="w-full max-w-md shrink-0 rounded-2xl border border-line bg-ink-950 shadow-[0_18px_50px_-18px_rgba(229,9,20,0.5)] ring-1 ring-black/40 sm:max-w-[29rem] lg:max-w-[32rem]"
              />
              <div className="min-w-0">
                <span className="tc inline-flex items-center gap-2 rounded-sm border border-accent-500/40 bg-accent-500/10 px-3 py-1 text-[10px] font-medium uppercase text-accent-400">
                  <Star className="h-3 w-3 fill-white text-accent-400" />
                  Cinelab at a glance
                </span>
                <h2 className="mt-4 font-display text-4xl font-semibold leading-[1.02] tracking-tight text-paper sm:text-5xl">
                  Your cinema is{" "}
                  <span className="font-light italic text-accent-400">waiting.</span>
                </h2>
                <p className="mt-4 max-w-xl text-base leading-relaxed text-paper/90">
                  Zero setup, no account, no subscription — movies, series and anime streamed from community extensions, in one app.
                </p>
                <ul className="mt-5 flex flex-wrap justify-center gap-2 sm:justify-start">
                  {glancePoints.map((point) => (
                    <li
                      key={point.label}
                      className="glass inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold text-paper/90"
                    >
                      <point.icon className="h-3.5 w-3.5 text-accent-400" aria-hidden="true" />
                      {point.label}
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {/* ── installation guide — three steps, no account, no signup ── */}
            <ol className="relative mx-auto mt-12 grid max-w-4xl grid-cols-1 gap-3 sm:grid-cols-3">
              {steps.map((step) => (
                <li
                  key={step.title}
                  className="glass flex items-start gap-3 rounded-2xl border border-line/70 p-4"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/15 bg-accent-500/10">
                    <step.icon className="h-4.5 w-4.5 text-accent-400" aria-hidden="true" />
                  </span>
                  <span>
                    <span className="block text-sm font-semibold text-paper">{step.title}</span>
                    <span className="mt-1 block text-xs leading-relaxed text-muted">{step.desc}</span>
                  </span>
                </li>
              ))}
            </ol>

            <div className="relative mx-auto mt-10 grid grid-cols-1 max-w-4xl gap-4 sm:grid-cols-3">
              {platforms.map((p, i) => {
                const { href, detail, soon } = metaFor(p);
                return (
                <Reveal key={p.name} delay={i * 120}>
                  <article className="card-glow flex h-full flex-col rounded-[1.6rem] border border-line bg-ink-950/90 p-6">
                    <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-accent-400">
                      {p.badge}
                    </span>
                    <span className="mt-4 flex h-12 w-12 items-center justify-center rounded-xl bg-accent-500">
                      <p.icon className="h-6 w-6 text-white" />
                    </span>
                    <h3 className="mt-4 font-display text-xl font-semibold text-paper">{p.name}</h3>
                    <p className="mt-2 flex-1 text-sm leading-relaxed text-muted">{p.desc}</p>
                    <p className="mt-4 flex items-center gap-1.5 text-xs font-medium text-muted">
                      <MonitorDown className="h-3.5 w-3.5" /> {detail} · Free
                    </p>
                    {soon ? (
                      <span
                        aria-disabled="true"
                        className="mt-4 inline-flex cursor-not-allowed items-center justify-center gap-2 rounded-full border border-line px-5 py-3 text-sm font-semibold text-muted"
                      >
                        <Hourglass className="h-4 w-4" aria-hidden="true" /> Coming soon
                      </span>
                    ) : (
                      <a
                        href={href ?? undefined}
                        target="_blank"
                        rel="noreferrer"
                        className={
                          p.primary
                            ? "mt-4 inline-flex items-center justify-center gap-2 rounded-full bg-accent-500 px-5 py-3 text-sm font-semibold text-white transition-all duration-300 hover:bg-accent-400 active:scale-[0.98]"
                            : "mt-4 inline-flex items-center justify-center gap-2 rounded-full border border-line px-5 py-3 text-sm font-semibold text-paper transition-all duration-300 hover:border-white/20 hover:text-accent-400 active:scale-[0.98]"
                        }
                      >
                        <Download className="h-4 w-4" /> {p.cta}
                      </a>
                    )}
                  </article>
                </Reveal>
                );
              })}
            </div>

            <Reveal delay={200}>
              <p className="relative mt-10 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-center text-xs text-muted">
                <span className="flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-accent-400" /> Signed, open-source builds
                </span>
                <span>Windows &amp; Linux — ready today</span>
                <span>Always the latest version from GitHub Releases</span>
                <span>No account needed — ever</span>
              </p>
            </Reveal>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
