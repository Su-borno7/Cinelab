#!/usr/bin/env node
/**
 * Writes resources/tmdb.key before electron-builder packages the app.
 *
 * The key itself lives ONLY in the TMDB_API_KEY GitHub Actions secret (the
 * same secret the Android release uses for BuildConfig.TMDB_API_KEY) and is
 * never committed to the repository. Release workflows set the env var, this
 * script copies it into resources/tmdb.key, and electron-builder packs that
 * file as an extra resource — exactly like Android ships the key inside the
 * APK. Local/dev builds without the secret produce an empty placeholder, and
 * the app falls back to the GitHub repo file (if any) and then to the user's
 * manually configured key in Settings.
 */
const fs = require('fs');
const path = require('path');

const out = path.join(__dirname, '..', 'resources', 'tmdb.key');
fs.mkdirSync(path.dirname(out), { recursive: true });

const key = String(process.env.TMDB_API_KEY || '').trim();
fs.writeFileSync(out, key ? key + '\n' : '');

if (key) {
  console.log('TMDB_API_KEY: secret copied to resources/tmdb.key for packaging (not committed)');
} else {
  console.log('TMDB_API_KEY: not set — packaging with an empty placeholder (repo/manual key fallback applies at runtime)');
}
