# inpspy

**Find what makes clicks slow.** Click around your app, and inpspy shows every slow click, tap or key press: how long it took, which element, and **which script is to blame**.

[![npm version](https://img.shields.io/npm/v/inpspy.svg)](https://www.npmjs.com/package/inpspy)
[![bundle size](https://img.shields.io/bundlephobia/minzip/inpspy)](https://bundlephobia.com/package/inpspy)
[![license](https://img.shields.io/npm/l/inpspy.svg)](./LICENSE)

![inpspy on a store page: clicking "Add to cart" took 328 ms, 281 ms of it in a third-party vendor-widget.js click handler](https://raw.githubusercontent.com/ckgiri/inpspy/main/assets/demo.png)

<sub>A real run in Microsoft Edge. Every number in the picture was measured.</sub>

## Quick start

**1. Install**

```sh
npm i -D inpspy
```

**2. Start it in development**

```js
if (process.env.NODE_ENV !== "production") {
  import("inpspy").then(({ start }) => start());
}
```

**3. Use your app**

Anything that takes **200 ms or more** pops up with the details. Click the **INP** pill in the corner to see them all.

> No install? Paste this into the DevTools console on any page:
> ```js
> import("https://esm.sh/inpspy").then((m) => m.start());
> ```

## Why

- ⏱️ **INP is a Core Web Vital.** It replaced FID in March 2024 and measures how fast your page responds to clicks, taps and typing.
- 🎯 **Google's targets:** 🟢 good ≤ 200 ms · 🟠 needs improvement ≤ 500 ms · 🔴 poor > 500 ms.
- 🤷 **Reports tell you the number, not the cause.** Search Console says "INP: 420 ms", but not *which* button or *which* script.
- 🔍 **inpspy shows the cause while you click:** the element, where the time went, and the scripts that ran, with **third-party scripts flagged**.
- 🪶 **Tiny and safe:** zero dependencies, about 9 KB gzipped, works with server rendering, development only.

## What you see

```
328 ms  click · needs improvement
button#add-to-cart  "Add to cart"
Input delay 0 ms   Processing 327 ms   Presentation 1 ms
281 ms · vendor-widget.js  third-party · click handler
 45 ms · app.js · addToCart() · click handler
```

Every slow interaction is split into **three parts**. The biggest one tells you what to fix:

| Part | What it means | How to fix it |
| --- | --- | --- |
| 🟣 **Input delay** | The page was **busy with something else** when you clicked | Break up long tasks, delay third-party scripts, lighten hydration |
| 🔵 **Processing** | **Your click handler** (or a script hooked into it) is slow | Update the screen first, then do the rest after yielding (`await scheduler.yield()`) |
| 🟢 **Presentation** | The browser is **slow to redraw** the page | Shrink the DOM, avoid layout thrashing, use `content-visibility: auto` |

The script lines show **which file** ran and for how long. **third-party** means a script from another domain, such as a tag manager, chat widget or A/B testing tool.

The **panel** shows the page's **INP estimate**, your last 50 interactions, **Copy report** (Markdown for issues and PRs) and **Clear**. Each slow interaction is also logged in the **console**, where you can click the element to find it in DevTools.

## Recipes

<details>
<summary><b>React</b></summary>

```jsx
import { lazy, Suspense } from "react";

const InpSpy =
  process.env.NODE_ENV !== "production"
    ? lazy(() => import("inpspy/react").then((m) => ({ default: m.InpSpy })))
    : () => null;

export function App() {
  return (
    <>
      <Routes />
      <Suspense fallback={null}>
        <InpSpy />
      </Suspense>
    </>
  );
}
```

`<InpSpy />` renders nothing. It starts on mount, stops on unmount, and is safe in Strict Mode. There's also a hook: `useInpSpy(options)`.

</details>

<details>
<summary><b>Next.js (App Router)</b></summary>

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

</details>

<details>
<summary><b>Vite</b></summary>

```js
// src/main.js
if (import.meta.env.DEV) {
  import("inpspy").then(({ start }) => start());
}
```

</details>

<details>
<summary><b>Send interactions to your own logging</b></summary>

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

`getReport("json")` returns everything at once, for example at the end of an end-to-end test.

</details>

## Options

```js
start({ threshold: 150, position: "bottom-left" });
```

| Option | Default | What it does |
| --- | --- | --- |
| `threshold` | `200` | Show interactions that take this many ms or more |
| `position` | `"bottom-right"` | `bottom-right`, `bottom-left`, `top-right` or `top-left` |
| `overlay` | `true` | Show the on-page overlay |
| `console` | `true` | Log slow interactions to the console |
| `toastDuration` | `8000` | How long a pop-up stays (ms). `0` keeps it until closed |
| `maxEntries` | `50` | How many interactions to keep |
| `durationThreshold` | `40` | Ignore interactions faster than this (ms, minimum 16) |
| `onInteraction` | — | Called with every recorded interaction |

<details>
<summary><b>Full API</b></summary>

| Export | What it does |
| --- | --- |
| `start(options?)` | Starts inpspy and returns `stop()`. Does nothing on the server |
| `getInteractions()` | The recorded interactions, oldest first |
| `getReport("markdown" \| "json")` | A report with the page INP estimate |
| `clear()` | Forgets recorded interactions and removes the pop-ups |
| `getSupport()` | `{ eventTiming, longAnimationFrames }` for this browser |
| `isRunning()` | Whether inpspy is running |
| `inpspy/react` | `<InpSpy {...options} />` and `useInpSpy(options)` |

Each interaction looks like this:

```ts
{
  duration: 328,                       // ms from the click to the next paint
  rating: "needs-improvement",         // "good" | "needs-improvement" | "poor"
  phases: { inputDelay: 0, processing: 327, presentationDelay: 1 },
  target: "button#add-to-cart",
  targetText: "Add to cart",           // never an input's value
  scripts: [
    { url: ".../vendor-widget.js", duration: 281, invoker: "BUTTON#add-to-cart.onclick", thirdParty: true, /* … */ },
  ],
  attribution: "loaf",                 // "loaf" | "none" | "unsupported"
  type: "pointer",                     // or "keyboard"
  events: ["pointerdown", "pointerup", "click"],
}
```

Also exported for your own tools: `rate`, `estimateInp`, `summarize`, `attributeScripts`, `describeElement`, `isThirdParty`, `formatReport`.

</details>

## Browser support

| Browser | Measures interactions | Names the scripts |
| --- | --- | --- |
| **Chrome, Edge, Opera, Brave** | ✅ | ✅ (version 123+) |
| **Firefox, Safari** | Depends on version ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceEventTiming#browser_compatibility)) | ❌ shows "attribution unavailable" |
| **Server / Node** | Safe to import, does nothing | — |

## Good to know

- 🧪 **For development.** Your real INP comes from real users (Search Console, CrUX, your monitoring). inpspy helps you find the cause on your own machine.
- 📱 **Your laptop is faster than your users' phones.** Focus on *which part* and *which script* is slowest, not the exact milliseconds. DevTools CPU throttling helps.
- 🔒 **Third-party function names** are often hidden by the browser for scripts loaded without CORS. The file name still shows.
- 🛡️ **It won't break your page.** The overlay is isolated (its own shadow DOM), never takes focus, and ignores clicks on itself.

## Sponsors

**Free and open source, MIT-licensed.** If this project saves you or your team time, sponsoring is the best way to give back. It funds maintenance, security fixes and new features across all my open-source packages, so they stay reliable, independent and free for everyone.

<p>
  <a href="https://github.com/sponsors/ckgiri"><img src="https://img.shields.io/badge/Sponsor-ckgiri-ea4aaa?logo=githubsponsors&logoColor=white" alt="Sponsor ckgiri on GitHub"></a>
</p>

| Sponsor as | You get |
|---|---|
| **A company** | Your logo here, with a link to your site, and early answers on issues that affect you |
| **An individual** | Your name here, and my thanks |

Thank you to everyone who supports this work. Your logo or name could be the first one here: [become a sponsor](https://github.com/sponsors/ckgiri).

## License

MIT © CK Giri
