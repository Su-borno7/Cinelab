import { useEffect, useState } from "react";
import {
  AppWindow,
  BadgeCheck,
  Clapperboard,
  Download,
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
  "https://github.com/Su-borno7/Cinelab/releases/download/desktop-v1.0.30/Cinelab-1.0.30-win-x64.exe";
const DESKTOP_LINUX_URL =
  "https://github.com/Su-borno7/Cinelab/releases/download/desktop-v1.0.30/Cinelab-1.0.30-linux-x86_64.AppImage";
const RELEASES_API = "https://api.github.com/repos/Su-borno7/Cinelab/releases?per_page=15";

type LiveAsset = { v?: string; size?: string; url?: string };

function useReleases() {
  const [live, setLive] = useState<{ android?: LiveAsset; windows?: LiveAsset; linux?: LiveAsset }>({});
  useEffect(() => {
    let cancelled = false;
    fetch(RELEASES_API, { headers: { Accept: "application/vnd.github+json" } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`releases: ${r.status}`))))
      .then((rels) => {
        if (cancelled || !Array.isArray(rels)) return;
        const find = (prefix: string) =>
          rels.find((r) => !r.prerelease && typeof r.tag_name === "string" && r.tag_name.startsWith(prefix));
        const androidRel = find("android-v");
        const desktopRel = find("desktop-v");
        const fmt = (b?: number) => (typeof b === "number" ? `${(b / 1048576).toFixed(1)} MB` : undefined);
        const pick = (rel: { assets?: { name?: string; browser_download_url?: string; size?: number }[] } | undefined, ext: string) =>
          (rel?.assets || []).find((a) => String(a?.name || "").toLowerCase().endsWith(ext));
        const apk = pick(androidRel, ".apk");
        const exe = pick(desktopRel, ".exe");
        const appImage = pick(desktopRel, ".appimage");
        const ver = (tag?: string, prefix?: string) =>
          typeof tag === "string" && prefix && tag.startsWith(prefix) ? tag.slice(prefix.length) : undefined;
        setLive({
          android: apk ? { v: ver(androidRel!.tag_name, "android-v"), size: fmt(apk.size), url: "download/Cinelab-latest.apk" } : undefined,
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
    badge: "Recommended for phones",
    desc: "One APK for phones, tablets & Android TV, Android 7.0+. D-pad/remote-friendly TV layouts included; in-app updater keeps you current automatically.",
    fallback: "APK",
    href: "download/Cinelab-latest.apk",
    cta: "Download APK",
    primary: true,
  },
  {
    icon: AppWindow,
    name: "Windows",
    badge: "For your computer",
    desc: "One-click installer for Windows 10/11 (x64) with everything bundled — zero setup.",
    fallback: "NSIS · x64",
    href: DESKTOP_WINDOWS_URL,
    cta: "Download for Windows",
    primary: false,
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
    desc: "Pick Android, Windows or Linux below and install it — nothing else is required. The same Android APK also runs on Android TV.",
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
    const l = p.name === "Android" ? live.android : p.name === "Windows" ? live.windows : live.linux;
    return {
      href: l?.url ?? p.href,
      detail: l ? `${l.v ? `v${l.v} · ` : ""}${l.size ?? p.fallback}` : p.fallback,
    };
  };
  return (
    <section id="download" className="relative overflow-x-hidden scroll-mt-28 py-20 sm:py-28" aria-label="Download Cinelab">
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal variant="zoom">
          <div className="grain relative overflow-hidden rounded-[2.5rem] border border-white/10 bg-gradient-to-b from-[#E50914]/25 via-ink-900 to-ink-950 px-6 py-14 sm:px-10 sm:py-16 lg:px-16">
            {/* ambience */}
            <div className="pointer-events-none absolute inset-0" aria-hidden="true">
              <div className="animate-glow absolute -top-32 left-1/4 h-72 w-96 rounded-full bg-[#E50914]/30 blur-[110px]" />
              <div className="absolute -bottom-32 right-1/4 h-72 w-96 rounded-full bg-[#E50914]/20 blur-[110px]" />
            </div>

            {/* ── app at a glance — the same Android wordmark artwork ── */}
            <div className="relative mx-auto flex max-w-4xl flex-col items-center gap-7 text-center sm:flex-row sm:gap-10 sm:text-left">
              <img
                src="cinelab-banner.png"
                alt="The Cinelab logo — a flat red ring-segment C beside the CINELAB wordmark, the same artwork used in the Android app"
                width={1280}
                height={360}
                className="w-full max-w-md shrink-0 rounded-2xl border border-white/10 bg-ink-950 shadow-[0_18px_50px_-18px_rgba(229,9,20,0.5)] ring-1 ring-black/40 sm:max-w-[29rem] lg:max-w-[32rem]"
              />
              <div className="min-w-0">
                <span className="inline-flex items-center gap-2 rounded-full border border-[#E50914]/40 bg-[#E50914]/15 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.22em] text-[#ff6b6b]">
                  <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                  Cinelab at a glance
                </span>
                <h2 className="mt-4 font-display text-4xl font-bold leading-[1.05] tracking-tight text-white sm:text-5xl">
                  Your cinema is{" "}
                  <span className="font-accent font-normal italic text-gradient">waiting.</span>
                </h2>
                <p className="mt-4 max-w-xl text-base leading-relaxed text-zinc-300">
                  Zero setup, no account, no subscription — movies, series and anime streamed from community extensions, in one app.
                </p>
                <ul className="mt-5 flex flex-wrap justify-center gap-2 sm:justify-start">
                  {glancePoints.map((point) => (
                    <li
                      key={point.label}
                      className="glass inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold text-zinc-200"
                    >
                      <point.icon className="h-3.5 w-3.5 text-[#ff6b6b]" aria-hidden="true" />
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
                  className="glass flex items-start gap-3 rounded-2xl border border-white/5 p-4"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#E50914]/20 ring-1 ring-[#E50914]/40">
                    <step.icon className="h-4.5 w-4.5 text-[#ff6b6b]" aria-hidden="true" />
                  </span>
                  <span>
                    <span className="block text-sm font-bold text-white">{step.title}</span>
                    <span className="mt-1 block text-xs leading-relaxed text-zinc-400">{step.desc}</span>
                  </span>
                </li>
              ))}
            </ol>

            <div className="relative mx-auto mt-10 grid grid-cols-1 max-w-4xl gap-4 sm:grid-cols-3">
              {platforms.map((p, i) => {
                const { href, detail } = metaFor(p);
                return (
                <Reveal key={p.name} delay={i * 120}>
                  <article className="card-glow flex h-full flex-col rounded-[1.6rem] border border-white/10 bg-ink-950/60 p-6 backdrop-blur">
                    <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#ff6b6b]">
                      {p.badge}
                    </span>
                    <span className="mt-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-[#E50914] to-[#E50914] shadow-lg shadow-[#E50914]/30">
                      <p.icon className="h-6 w-6 text-white" />
                    </span>
                    <h3 className="mt-4 font-display text-xl font-bold text-white">{p.name}</h3>
                    <p className="mt-2 flex-1 text-sm leading-relaxed text-zinc-400">{p.desc}</p>
                    <p className="mt-4 flex items-center gap-1.5 text-xs font-medium text-zinc-500">
                      <MonitorDown className="h-3.5 w-3.5" /> {detail} · Free
                    </p>
                    <a
                      href={href}
                      target="_blank"
                      rel="noreferrer"
                      className={
                        p.primary
                          ? "btn-sheen mt-4 inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#E50914] via-[#E50914] to-[#E50914] px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-[#E50914]/30 transition-all duration-300 hover:scale-[1.02] hover:shadow-[#E50914]/50 active:scale-[0.98]"
                          : "glass mt-4 inline-flex items-center justify-center gap-2 rounded-full px-5 py-3 text-sm font-semibold text-white transition-all duration-300 hover:bg-white/10 active:scale-[0.98]"
                      }
                    >
                      <Download className="h-4 w-4" /> {p.cta}
                    </a>
                  </article>
                </Reveal>
                );
              })}
            </div>

            <Reveal delay={200}>
              <p className="relative mt-10 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-center text-xs text-zinc-400">
                <span className="flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-emerald-400" /> Signed, open-source builds
                </span>
                <span>Android TV-ready</span>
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
