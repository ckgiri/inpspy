# inpspy

**Find what makes clicks slow.** inpspy is a development overlay for INP (Interaction to Next Paint). Click around your app and every slow click, tap or key press pops up with its time, the element, where the time went (input delay, processing, presentation) and the scripts that ran, third-party ones flagged.

[![npm version](https://img.shields.io/npm/v/inpspy.svg)](https://www.npmjs.com/package/inpspy)
[![bundle size](https://img.shields.io/bundlephobia/minzip/inpspy)](https://bundlephobia.com/package/inpspy)
[![license](https://img.shields.io/npm/l/inpspy.svg)](./LICENSE)

![inpspy on a store page: clicking "Add to cart" took 328 ms, 280 ms of it in a third-party vendor-widget.js click handler](https://raw.githubusercontent.com/ckgiri/inpspy/main/assets/demo.png)

<sub>A real run in Microsoft Edge: the "Add to cart" handler of a fake third-party widget busy-waits 280 ms. Every number in the picture is measured.</sub>

## Quick start

```sh
npm i -D inpspy
```

```js
if (process.env.NODE_ENV !== "production") {
  import("inpspy").then(({ start }) => start());
}
```

Then use your app. Interactions of 200 ms or more show a toast and a grouped report in the console; the **INP** pill in the corner opens the panel with all of them.

## Why

- ⏱️ **INP is a Core Web Vital.** It replaced First Input Delay (FID) in March 2024. It measures how long a page takes to visually respond to clicks, taps and key presses.
- 🎯 **Google's thresholds:** good ≤ 200 ms, needs improvement ≤ 500 ms, poor above 500 ms, assessed at the 75th percentile of page loads.
- 🤷 **Field tools tell you the number, not the cause.** Search Console, CrUX and RUM dashboards report "INP 420 ms" but rarely which element, which handler or which script made it slow.
- 🔍 **inpspy shows the cause live, while you click.** The element, the phase that took the time and the scripts that ran, with third-party scripts flagged. No extension, no profiler session to dig through.
- 🪶 **Zero dependencies,** 9 KB min+gzip, SSR safe, and meant to be loaded in development only.

## What you see

A toast for each slow interaction:

```
328 ms  click · needs improvement
button#add-to-cart  "Add to cart"
[███████████████████████████████████████████]
Input delay 1 ms   Processing 325 ms   Presentation 2 ms
280 ms · vendor-widget.js  third-party · click handler
45 ms · app.js · addToCart() · click handler
```

The bar splits the interaction into the three phases INP is made of. They always add up to the total.

| Phase | From → to | Usually long because |
| --- | --- | --- |
| **Input delay** | the input → the first event handler starts | the main thread was busy with other work: a long task, a timer, hydration, a third-party script |
| **Processing** | first handler starts → last handler ends | your event handlers (pointerdown, pointerup, click, keydown…) do too much work |
| **Presentation delay** | handlers end → next frame painted | rendering: style recalculation, layout, paint of a large or complex DOM |

The script lines come from the [Long Animation Frames API](https://developer.chrome.com/docs/web-platform/long-animation-frames): each script that ran 5 ms or more during the interaction, longest first, with what called it (`click handler`, `setTimeout callback`, `script evaluation`, …). Scripts from another origin than the page are marked **third-party**. Function names are shown when the browser reports them (it usually doesn't for cross-origin scripts loaded without CORS).

The **panel** (click the INP pill) shows the page INP estimate, the last 50 interactions with the same details, **Copy report** (Markdown, ready for an issue or PR) and **Clear**. Each slow interaction is also logged to the console as a collapsed group with the element itself, so you can click it to reveal it in the Elements panel.

## Recipes

### Plain JavaScript (development only)

```js
// main.js
if (process.env.NODE_ENV !== "production") {
  import("inpspy").then(({ start }) => start({ threshold: 150, position: "bottom-left" }));
}
```

The dynamic `import()` keeps inpspy out of your production bundle: bundlers drop the dead branch.

### React

```jsx
import { lazy, Suspense } from "react";

const InpSpy =
  process.env.NODE_ENV !== "production" ? lazy(() => import("inpspy/react").then((m) => ({ default: m.InpSpy }))) : () => null;

export function App() {
  return (
    <>
      <Routes />
      <Suspense fallback={null}>
        <InpSpy threshold={150} />
      </Suspense>
    </>
  );
}
```

`<InpSpy />` renders nothing; it starts inpspy on mount and stops it on unmount. It is Strict Mode safe: the extra mount and unmount of development leave exactly one running session. The hook form is `useInpSpy(options)`. Both take the [options](#api-reference) of `start()`.

### Next.js (App Router)

```tsx
// app/inp-spy.tsx
"use client";

import dynamic from "next/dynamic";

const InpSpy = dynamic(() => import("inpspy/react").then((m) => m.InpSpy), { ssr: false });

export function DevInpSpy() {
  return process.env.NODE_ENV === "development" ? <InpSpy /> : null;
}
```

```tsx
// app/layout.tsx
import { DevInpSpy } from "./inp-spy";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <DevInpSpy />
      </body>
    </html>
  );
}
```

`inpspy/react` starts with `"use client"`, and importing `inpspy` on the server never throws (`start()` there does nothing), so it is safe in server components too.

### Vite

```js
// src/main.js
if (import.meta.env.DEV) {
  import("inpspy").then(({ start }) => start());
}
```

### Paste into the DevTools console (no install)

```js
import("https://esm.sh/inpspy").then((m) => m.start());
```

Works on any page that allows loading scripts from a CDN (a strict Content Security Policy blocks it). It also sees earlier interactions the browser buffered (those of 104 ms or more), but the attribution of those may be incomplete.

### Send interactions to your own logging

```js
import { start } from "inpspy";

start({
  overlay: false,
  console: false,
  onInteraction(interaction) {
    if (interaction.rating === "good") return;
    navigator.sendBeacon("/dev-metrics", JSON.stringify(interaction));
  },
});
```

`onInteraction` is called for every recorded interaction (at or above `durationThreshold`, 40 ms by default), slow or not. The object is plain JSON: duration, rating, phases, target selector, scripts. `getReport("json")` gives you everything at once, for example from an end-to-end test.

## How to fix common causes

- **Long processing: break up the work in your handlers.** Do the visible update first, then yield to the main thread (`await scheduler.yield()` where supported, or `await new Promise((r) => setTimeout(r, 0))`) before analytics, storage or other non-urgent work.
- **Third-party scripts in your handlers or input delay: defer them.** Load tag managers, chat widgets and A/B testing scripts with `async`/`defer` or after the page is interactive, and send their tracking calls after the next paint instead of inside the click handler.
- **Long input delay: shorten long tasks.** Timers, hydration and big script evaluation that block the main thread delay every input that arrives meanwhile. Split them up and yield between chunks.
- **Long presentation delay or forced layout: avoid layout thrashing.** Don't read layout (`offsetHeight`, `getBoundingClientRect()`) right after writing styles in a loop; batch reads before writes. inpspy shows forced style and layout time per script in the report.
- **Long presentation delay: reduce DOM size and rendering work.** Large DOMs make every style and layout pass slower. Virtualize long lists, use `content-visibility: auto` for off-screen sections and avoid re-rendering large trees on every click.

## API reference

```js
import { start, getInteractions, getReport, clear } from "inpspy";

const stop = start({ threshold: 200 });
// …click around…
console.log(getReport()); // Markdown
stop();
```

<details>
<summary><b><code>start(options?)</code> → <code>stop()</code></b></summary>

Starts measuring and returns a function that stops it (removes the overlay, disconnects the observers). Calling `start()` again replaces the running session. On the server it does nothing and returns a no-op.

| Option | Default | Description |
| --- | --- | --- |
| `threshold` | `200` | Interactions at or above this many ms show a toast and a console report |
| `durationThreshold` | `40` | Event Timing `durationThreshold`: shorter interactions are not recorded at all (Chromium minimum: 16) |
| `overlay` | `true` | Show the on-page overlay |
| `console` | `true` | Log a grouped console report for each slow interaction |
| `maxEntries` | `50` | How many interactions the panel and `getInteractions()` keep |
| `position` | `"bottom-right"` | `"bottom-right"`, `"bottom-left"`, `"top-right"` or `"top-left"` |
| `toastDuration` | `8000` | How long a toast stays, in ms (paused while hovered or focused); `0` keeps toasts until closed |
| `onInteraction` | none | `(interaction) => void`, called for every recorded interaction |

</details>

<details>
<summary><b><code>InpInteraction</code></b></summary>

```ts
{
  id: number;                      // the browser's interactionId
  type: "pointer" | "keyboard";
  events: string[];                // ["pointerdown", "pointerup", "click"]
  startTime: number;               // ms since navigation start
  duration: number;                // ms from the input to the next paint
  rating: "good" | "needs-improvement" | "poor";
  phases: { inputDelay: number; processing: number; presentationDelay: number };
  target: string;                  // "button#add-to-cart", "section#cart button.remove", "(removed element)"
  targetText: string;              // "Add to cart" (aria-label, title, alt, placeholder or text; never an input's value)
  scripts: InpScript[];            // longest first
  attribution: "loaf" | "none" | "unsupported";
  url: string;
}

InpScript = {
  url: string;                     // "" when the browser doesn't report one
  functionName: string;            // often "" for cross-origin scripts
  invoker: string;                 // "BUTTON#add-to-cart.onclick", "TimerHandler:setTimeout"
  invokerType: string;             // "event-listener", "user-callback", "classic-script", …
  duration: number;
  forcedStyleAndLayoutDuration: number;
  startTime: number;
  thirdParty: boolean;             // different origin than the page
}
```

`attribution` is `"none"` when no long animation frame (50 ms or more) overlapped the interaction, and `"unsupported"` when the browser has no Long Animation Frames API.

</details>

<details>
<summary><b>Other exports</b></summary>

- `getInteractions()`: the recorded interactions, oldest first (a copy). Kept after `stop()`, reset by the next `start()`.
- `getReport(format?)`: `"markdown"` (default) or `"json"`, with the page INP estimate.
- `clear()`: forget the recorded interactions and remove the toasts.
- `getSupport()`: `{ eventTiming, longAnimationFrames }` for the current browser.
- `isRunning()`: whether a session is running.
- The pure helpers the overlay uses, for your own tooling: `rate(ms)`, `estimateInp(durations, interactionCount)`, `summarize(entries)`, `attributeScripts(start, end, loafEntries, pageOrigin)`, `describeElement(element)`, `isThirdParty(url, pageOrigin)`, `formatReport(interactions, context, format)`.
- `inpspy/react`: `<InpSpy {...options} />` and `useInpSpy(options)`.

The page INP estimate follows web-vitals: the longest interaction, or with 50 or more interactions, roughly the 98th percentile (one interaction skipped per 50). The interaction count comes from `performance.interactionCount` where the browser has it.

</details>

## Browser support

- **Chromium browsers** (Chrome, Edge, Opera, Brave): everything, including script attribution, which needs the Long Animation Frames API (**Chromium 123+**). The test suite runs in Microsoft Edge.
- **Firefox and Safari:** support for the Event Timing API (and its `interactionId`) varies by version; neither has Long Animation Frames. Where Event Timing is available inpspy measures interactions and shows "attribution unavailable"; where it isn't, the panel says so and nothing is recorded. See [MDN](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceEventTiming#browser_compatibility) for the current state.
- **Server / Node:** importing is safe and `start()` is a no-op.

## Good to know

- **A development tool, not a replacement for field data.** Your INP is what real users experience (CrUX, Search Console, your RUM). inpspy helps you find and fix the cause of slow interactions on your machine.
- **Your numbers are not your users' numbers.** A fast laptop hides problems a mid-range phone has; DevTools CPU throttling helps but isn't exact. Open DevTools and the overlay itself add a little overhead. Look at which phase and which script dominate, not at the exact milliseconds.
- **Event Timing rounds durations to 8 ms** and only reports interactions of `durationThreshold` (40 ms) or more, so fast interactions are not in the list.
- **Attribution is per frame.** Scripts are matched by time to the long animation frames that overlap the interaction; a script running in the same frame for another reason (a timer, for example) is listed too, which is usually what you want for input delay.
- **inpspy ignores clicks on its own overlay,** lives in a shadow root (page CSS can't break it and it can't break the page) and never moves focus.

## License

MIT © CK Giri
