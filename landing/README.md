# Cinelab website — source

Source for the site deployed at <https://su-borno7.github.io/Skystream/> (GitHub Pages).

Vite + React 19 + Tailwind CSS v4, built as a single HTML file (`vite-plugin-singlefile`).

## Build

```sh
cd landing
npm ci
npm run build   # outputs straight into ../website/
```

`website/` is the deployable artifact — it is uploaded to GitHub Pages by
`.github/workflows/deploy-pages.yml` on every push that touches `website/**`.
Never edit `website/index.html` by hand; edit `landing/` and rebuild.

## Notes

- Asset URLs must stay relative (`base: "./"`, no leading `/`) so the site works
  under the project-pages subpath `/Skystream/`.
- All titles, artwork, ratings and testimonials on the page are fictional
  demonstrations (original illustration) — see the page footer. Real download
  size/version metadata is fetched live from the GitHub Releases API at runtime.
- Poster/illustration assets live in `public/` and are copied into `website/` by the build.
