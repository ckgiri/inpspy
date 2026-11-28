import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { getInteractions } from "inpspy";
import { InpSpy } from "../../src/react.js";

/* A Strict Mode app (development build) driven from puppeteer through window.app. */

const container = document.getElementById("root")!;
let root: Root | null = null;

const app = {
  mount() {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <InpSpy threshold={100} toastDuration={0} console={false} />
      </StrictMode>,
    );
  },
  unmount() {
    root?.unmount();
    root = null;
  },
  interactions: () => getInteractions(),
};

declare global {
  interface Window {
    app: typeof app;
  }
}

window.app = app;
