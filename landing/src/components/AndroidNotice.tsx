import { useEffect, useState } from "react";
import { ArrowRight, Clapperboard, X } from "lucide-react";

const STORAGE_KEY = "cinelab-android-notice-v1";

/**
 * Android-status notice: the Android version is in development.
 * Slim, dismissible, always first in the page flow. Dismissal is remembered
 * locally so returning visitors aren't nagged — nothing leaves the device.
 */
export default function AndroidNotice() {
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(STORAGE_KEY) === "dismissed") setHidden(true);
    } catch {
      /* private mode / storage unavailable — leave the notice visible */
    }
  }, []);

  if (hidden) return null;

  const dismiss = () => {
    try {
      window.localStorage.setItem(STORAGE_KEY, "dismissed");
    } catch {
      /* ignore */
    }
    setHidden(true);
  };

  return (
    <div role="note" aria-label="Android availability notice" className="relative border-b border-accent-500/40 bg-ink-900">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 sm:flex-nowrap sm:px-6 lg:px-8">
        <Clapperboard className="h-4 w-4 shrink-0 text-accent-400" strokeWidth={1.8} aria-hidden="true" />
        <p className="min-w-0 flex-1 text-[12px] leading-snug text-paper/90">
          <span className="font-semibold text-paper">Android is in development.</span>{" "}
          The Android version will be available soon — we kindly ask for your cooperation and
          patience in the meantime. Windows &amp; Linux builds are ready today.
        </p>
        <a
          href="#download"
          className="group inline-flex shrink-0 items-center gap-1.5 rounded-full py-1 text-[12px] font-semibold text-accent-400 transition-colors duration-300 hover:text-accent-300"
        >
          Get the desktop app
          <ArrowRight className="h-3.5 w-3.5 transition-transform duration-300 group-hover:translate-x-0.5" aria-hidden="true" />
        </a>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss notice"
          className="shrink-0 rounded-full p-1.5 text-muted transition-colors duration-300 hover:bg-white/5 hover:text-paper"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
