import { StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import "./index.css";
import App from "./App";

const el = document.getElementById("root")!;
const app = (
  <StrictMode>
    <App />
  </StrictMode>
);

if (el.hasAttribute("data-prerendered")) {
  // Static prerendered markup (old TV browsers get content without JS;
  // capable browsers take over interactively via hydration).
  hydrateRoot(el, app);
} else {
  createRoot(el).render(app);
}
