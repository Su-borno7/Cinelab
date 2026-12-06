import { StrictMode } from "react";
import { renderToString } from "react-dom/server";
import App from "./App";

/**
 * SSR entry used at build time to prerender the landing page to static
 * HTML so the site renders on ancient TV/browser engines (no ES modules,
 * no @layer, no JS at all). Run via `vite build --ssr`.
 */
export function render() {
  return renderToString(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
