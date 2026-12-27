import { useEffect, useRef, useState } from "react";
import { Check, CheckCircle2, Copy } from "lucide-react";
import { repoLinks } from "../data/repositories";

type RepoLink = (typeof repoLinks)[number];

function RepoRow({ repo }: { repo: RepoLink }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const shortUrl = repo.url.replace(/^https?:\/\//, "");

  const copy = async () => {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(repo.url);
        ok = true;
      } else {
        const ta = document.createElement("textarea");
        ta.value = repo.url;
        ta.style.cssText = "position:fixed;top:0;left:0;opacity:0";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        try {
          ok = document.execCommand("copy");
        } catch {
          ok = false;
        }
        document.body.removeChild(ta);
      }
    } catch {
      ok = false;
    }
    if (ok) {
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <li className="flex items-center gap-2 rounded-2xl border border-line bg-white/[0.04] px-3 py-2.5 transition-colors duration-300 hover:border-white/15">
      <a href={repo.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-[12px] font-semibold text-zinc-100">
          <span className="truncate">{repo.name}</span>
          {repo.verified ? (
            <CheckCircle2
              className="h-3.5 w-3.5 shrink-0 text-accent-400"
              aria-label="Verified in the desktop catalogue"
            />
          ) : null}
        </span>
        <span className="mt-0.5 block break-all text-[10px] leading-snug text-muted">
          {shortUrl}
        </span>
      </a>
      <button
        type="button"
        onClick={copy}
        aria-label={`Copy repository URL ${shortUrl}`}
        className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wide transition-all duration-200 ${
          copied
            ? "border-white/20 bg-accent-500/10 text-accent-300"
            : "border-accent-500/40 bg-accent-500/10 text-accent-400 hover:bg-accent-500/15 hover:text-accent-300"
        }`}
      >
        {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
        {copied ? "Copied" : "Copy"}
      </button>
    </li>
  );
}

export default function RepoList() {
  return (
    <div className="mt-6">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
          Community catalogue · {repoLinks.length} repositories
        </p>
        <p className="text-[10px] text-muted/70">Verified first</p>
      </div>
      <ul
        id="repo-catalogue"
        className="mt-2 max-h-80 space-y-2 overflow-y-auto pr-1 text-left"
        aria-label="Community repositories (third-party)"
      >
        {repoLinks.map((repo) => (
          <RepoRow key={repo.url} repo={repo} />
        ))}
      </ul>
    </div>
  );
}
