import { useEffect, useState } from "react";
import {
  AppWindow,
  BadgeCheck,
  Download,
  ListPlus,
  MonitorDown,
  Play,
  ShieldCheck,
  Smartphone,
  Terminal,
} from "lucide-react";
import { Reveal } from "../hooks/useReveal";

// Fallbacks for the desktop cards when the unauthenticated releases API is
// unreachable/rate-limited: pinned direct downloads of the latest desktop
// release, never the releases page. Bump these pins when desktop-v releases
// advance (the live API path already resolves the newest assets when it
// works, so this only affects the offline fallback).
const DESKTOP_WINDOWS_URL =
  "https://github.com/Su-borno7/Cinelab/releases/download/desktop-v1.0.51/Cinelab-1.0.51-win-x64.exe";
const DESKTOP_LINUX_URL =
  "https://github.com/Su-borno7/Cinelab/releases/download/desktop-v1.0.51/Cinelab-1.0.51-linux-x86_64.AppImage";
const ANDROID_APK_URL =
  "https://github.com/Su-borno7/Cinelab/releases/download/android-v1.0.62/Cinelab-1.0.62-android.apk";
const RELEASES_API = "https://api.github.com/repos/Su-borno7/Cinelab/releases?per_page=25";

type LiveAsset = { v?: string; size?: string; url?: string };

function useReleases() {
  const [live, setLive] = useState<{ windows?: LiveAsset; linux?: LiveAsset; android?: LiveAsset }>({});
  useEffect(() => {
    let cancelled = false;
    fetch(RELEASES_API, { headers: { Accept: "application/vnd.github+json" } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`releases: ${r.status}`))))
      .then((rels) => {
        if (cancelled || !Array.isArray(rels)) return;
        const find = (prefix: string) =>
          rels.find((r) => !r.prerelease && typeof r.tag_name === "string" && r.tag_name.startsWith(prefix));
        const desktopRel = find("desktop-v");
        const androidRel = find("android-v");
        const fmt = (b?: number) => (typeof b === "number" ? `${(b / 1048576).toFixed(1)} MB` : undefined);
        const pick = (rel: { assets?: { name?: string; browser_download_url?: string; size?: number }[] } | undefined, ext: string) =>
          (rel?.assets || []).find((a) => String(a?.name || "").toLowerCase().endsWith(ext));
        const exe = pick(desktopRel, ".exe");
        const appImage = pick(desktopRel, ".appimage");
        const apk = pick(androidRel, ".apk");
        const ver = (tag?: string, prefix?: string) =>
          typeof tag === "string" && prefix && tag.startsWith(prefix) ? tag.slice(prefix.length) : undefined;
        setLive({
          windows: exe ? { v: ver(desktopRel!.tag_name, "desktop-v"), size: fmt(exe.size), url: exe.browser_download_url } : undefined,
          linux: appImage ? { v: ver(desktopRel!.tag_name, "desktop-v"), size: fmt(appImage.size), url: appImage.browser_download_url } : undefined,
          android: apk ? { v: ver(androidRel!.tag_name, "android-v"), size: fmt(apk.size), url: apk.browser_download_url } : undefined,
        });
      })
      .catch(() => undefined); // offline/rate-limited → pinned fallbacks below
    return () => {
      cancelled = true;
    };
  }, []);
  return live;
}

const desktopPlatforms = [
  {
    icon: AppWindow,
    name: "Windows",
    hint: "For your computer",
    desc: "One-click installer for Windows 10/11 (x64) — zero setup, everything bundled.",
    fallback: "NSIS · x64",
    href: DESKTOP_WINDOWS_URL,
    cta: "Download for Windows",
  },
  {
    icon: Terminal,
    name: "Linux",
    hint: "Power user's pick",
    desc: "Portable AppImage for x86_64 — any modern distro. chmod +x and it runs.",
    fallback: "AppImage · x86_64",
    href: DESKTOP_LINUX_URL,
    cta: "Download for Linux",
  },
];

// Compact horizontal install strip — three steps, one line each.
const steps = [
  { icon: Download, title: "Get the build", desc: "Windows, Linux or Android — nothing else required." },
  { icon: ListPlus, title: "Add an extension repo", desc: "Paste a community .cs3 repo URL. Opt-in." },
  { icon: Play, title: "Press play", desc: "Subtitles, resume and downloads included." },
];

export default function Cta() {
  const live = useReleases();
  const metaFor = (p: (typeof desktopPlatforms)[number]) => {
    const l = p.name === "Windows" ? live.windows : live.linux;
    return {
      href: l?.url ?? p.href,
      detail: l ? `${l.v ? `v${l.v} · ` : ""}${l.size ?? p.fallback}` : p.fallback,
    };
  };
  const androidMeta = {
    href: live.android?.url ?? ANDROID_APK_URL,
    detail: live.android ? `${live.android.v ? `v${live.android.v} · ` : ""}${live.android.size ?? "APK"}` : "APK",
  };
  return (
    <section id="download" className="relative overflow-x-hidden scroll-mt-28 py-16 sm:py-20" aria-label="Download Cinelab">
      {/* soft red ambience only — no banner, no clutter */}
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <div className="absolute -top-24 left-1/2 h-72 w-[42rem] -translate-x-1/2 rounded-full glow-soft" />
      </div>

      <div className="relative mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        {/* ── headline ── */}
        <Reveal className="mx-auto max-w-3xl text-center">
          <span className="tc inline-flex items-center gap-2 rounded-sm border border-accent-500/40 bg-accent-500/10 px-3 py-1 text-[10px] font-medium uppercase text-accent-400">
            <BadgeCheck className="h-3 w-3" aria-hidden="true" />
            Free &amp; open source
          </span>
          <h2 className="mt-4 font-display text-4xl font-extrabold leading-[1.02] tracking-[-0.02em] text-paper sm:text-5xl">
            Your cinema is{" "}
            <span className="font-accent font-light italic text-accent-400">waiting.</span>
          </h2>
          <p className="mt-4 text-base leading-relaxed text-muted sm:text-lg">
            Zero setup, no account, no subscription — films, series and anime from community
            extensions, ready to stream tonight.
          </p>
        </Reveal>

        {/* ── active builds: Windows + Linux side by side ── */}
        <div className="mx-auto mt-10 grid max-w-4xl grid-cols-1 gap-5 sm:grid-cols-2">
          {desktopPlatforms.map((p) => {
            const { href, detail } = metaFor(p);
            return (
              <article
                key={p.name}
                className="card-glow flex flex-col rounded-3xl border border-line bg-ink-800 p-6 text-left sm:p-7"
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="flex h-14 w-14 items-center justify-center rounded-2xl border border-accent-500/30 bg-accent-500/10">
                    <p.icon className="h-7 w-7 text-accent-400" aria-hidden="true" />
                  </span>
                  <span className="tc text-[9px] font-semibold uppercase tracking-[0.18em] text-muted">
                    {p.hint}
                  </span>
                </div>
                <h3 className="mt-4 font-display text-2xl font-extrabold tracking-tight text-paper">{p.name}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">{p.desc}</p>
                <p className="mt-3 flex items-center gap-1.5 text-[11px] font-medium text-muted">
                  <MonitorDown className="h-3.5 w-3.5" aria-hidden="true" /> {detail} · Free
                </p>
                <a
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-full bg-accent-500 px-5 py-3.5 text-sm font-semibold text-white transition-all duration-300 hover:bg-accent-400 active:scale-[0.98]"
                >
                  <Download className="h-4 w-4" aria-hidden="true" /> {p.cta}
                </a>
              </article>
            );
          })}
        </div>

        {/* ── Android — one APK for phones, tablets & Android TV ── */}
        <div
          className="mx-auto mt-4 flex max-w-4xl flex-wrap items-center gap-x-5 gap-y-4 rounded-2xl border border-line bg-ink-800 px-5 py-4 sm:flex-nowrap"
          aria-label="Download for Android"
        >
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-accent-500/30 bg-accent-500/10">
            <Smartphone className="h-7 w-7 text-accent-400" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1 basis-56">
            <span className="flex flex-wrap items-center gap-2 text-base font-extrabold text-paper">
              Android
              <span className="tc rounded-sm border border-accent-500/40 bg-accent-500/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-[0.16em] text-accent-400">
                Phones &amp; TV
              </span>
            </span>
            <span className="mt-0.5 block text-xs leading-relaxed text-muted">
              One APK for phones, tablets and Android TV — sideload it from GitHub Releases.
            </span>
            <span className="mt-1.5 flex items-center gap-1.5 text-[11px] font-medium text-muted">
              <MonitorDown className="h-3.5 w-3.5" aria-hidden="true" /> {androidMeta.detail} · Free
            </span>
          </span>
          <a
            href={androidMeta.href}
            target="_blank"
            rel="noreferrer"
            className="inline-flex w-full shrink-0 items-center justify-center gap-2 rounded-full bg-accent-500 px-6 py-3.5 text-sm font-semibold text-white transition-all duration-300 hover:bg-accent-400 active:scale-[0.98] sm:w-auto"
          >
            <Download className="h-4 w-4" aria-hidden="true" /> Download for Android
          </a>
        </div>

        {/* ── install strip — three compact horizontal steps ── */}
        <ol className="mx-auto mt-8 grid max-w-4xl grid-cols-1 gap-2 sm:grid-cols-3">
          {steps.map((step, i) => (
            <li
              key={step.title}
              className="flex items-center gap-3 rounded-2xl border border-line/60 bg-ink-900/70 px-4 py-3 text-left"
            >
              <span className="tc flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-accent-500/30 bg-accent-500/10 text-[13px] font-semibold text-accent-400">
                {i + 1}
              </span>
              <span className="min-w-0">
                <span className="block text-[13px] font-semibold leading-tight text-paper">{step.title}</span>
                <span className="mt-0.5 block text-[11px] leading-snug text-muted">{step.desc}</span>
              </span>
            </li>
          ))}
        </ol>

        {/* ── fine print ── */}
        <p className="relative mt-7 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-center text-[11px] text-muted">
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 text-accent-400" aria-hidden="true" /> Signed, open-source builds
          </span>
          <span>Always the latest version from GitHub Releases</span>
          <span>No account needed — ever</span>
        </p>
      </div>
    </section>
  );
}
