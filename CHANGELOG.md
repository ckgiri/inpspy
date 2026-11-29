# Changelog

## 1.0.1

- Simpler README: 3-step quick start, a "what it means / how to fix it" table for the three phases, collapsible recipes and a plain options table. No code changes.

## 1.0.0

First release.

- `start(options)` measures every click, tap and key press with the Event Timing API (`durationThreshold` 40 ms by default, `buffered: true`), groups entries by `interactionId` and keeps the longest one per interaction.
- Splits each interaction into input delay, processing and presentation delay. Handlers of pointerdown, pointerup and click painted in the same frame all count as processing, and the three phases always add up to the duration.
- Script attribution from the Long Animation Frames API (Chromium 123+): the scripts that ran during the interaction, longest first, with URL, function name, invoker (`click handler`, `setTimeout callback`, …), forced layout time and a third-party flag (different origin than the page). Degrades to "attribution unavailable" where the API is missing.
- A readable target selector (`button#buy`, `section#cart button.remove`, `[data-testid]`) plus a short text hint. Still named when a handler removed the element (Event Timing then reports `target: null`). Never reads an input's value.
- Page INP estimate as web-vitals computes it (longest interaction; one skipped per 50 interactions).
- Overlay in a shadow root: a toast per slow interaction (default 200 ms and up) with the phase bar and the top 3 scripts, and a panel with the page INP estimate, the last `maxEntries` interactions, "Copy report" (Markdown) and "Clear". Four corner positions, light and dark, `prefers-reduced-motion`, keyboard accessible, never moves focus, ignores clicks on itself.
- A grouped console report per slow interaction (with the element, clickable in DevTools), `onInteraction` callback, `getInteractions()`, `getReport("markdown" | "json")`, `clear()`, `getSupport()` and `isRunning()`.
- `inpspy/react`: `<InpSpy />` and `useInpSpy()`, Strict Mode safe, `"use client"` for the Next.js App Router.
- SSR safe: importing on the server never throws and `start()` there is a no-op. Zero runtime dependencies.
