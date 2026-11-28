// @vitest-environment node
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { InpInteraction } from "../src/types.js";
import { HTML, JS, bundle, findBrowser, serve, type Served } from "./helpers.js";

/*
 * Real-browser test. inpspy (bundled from src as a plain ES module, the way dist/index.js and a CDN serve
 * it) runs in headless Edge. Clicks are real, trusted input from puppeteer (CDP). The slow click handler
 * lives in /slow-vendor.js, loaded from another origin (localhost vs 127.0.0.1) so it is third-party.
 */

const browserPath = findBrowser();
if (!browserPath) {
  console.warn("Skipping the real-browser test: Microsoft Edge was not found (set BROWSER_PATH to a Chromium browser).");
}

const PAGE = (_origin: string, other: string) => `<!doctype html><html><head><meta charset="utf-8"><title>inpspy test</title>
<style>button{font-size:16px;padding:10px 16px;margin:20px}</style></head>
<body><main id="app">
  <button id="slow" class="btn primary">Slow button</button>
  <button class="fast" data-testid="fast-btn">Fast button</button>
  <section id="cart"><button class="remove-me">Remove item</button></section>
</main>
<script src="${other}slow-vendor.js"></script>
<script>
  document.querySelector(".remove-me").addEventListener("click", (e) => { const end = performance.now() + 250; while (performance.now() < end) {} e.currentTarget.remove(); });
  document.querySelector(".fast").addEventListener("click", () => { window.fastClicks = (window.fastClicks || 0) + 1; });</script>
<script type="module">
  window.inpspy = await import("/inpspy.js");
</script>
</body></html>`;

const SLOW_VENDOR = `document.getElementById("slow").addEventListener("click", function vendorClick() {
  const end = performance.now() + 300;
  while (performance.now() < end) {}
});`;

const REACT_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>inpspy react</title></head>
<body><div id="root"></div><button id="slow">Slow</button>
<script>
  // Count live PerformanceObservers, to check that Strict Mode leaves exactly one session.
  window.observers = 0;
  const observe = PerformanceObserver.prototype.observe, disconnect = PerformanceObserver.prototype.disconnect;
  PerformanceObserver.prototype.observe = function (...a) { if (!this.__on) { this.__on = true; window.observers++; } return observe.apply(this, a); };
  PerformanceObserver.prototype.disconnect = function () { if (this.__on) { this.__on = false; window.observers--; } return disconnect.call(this); };
  document.getElementById("slow").addEventListener("click", () => { const end = performance.now() + 300; while (performance.now() < end) {} });
</script>
<script src="/react-app.js"></script></body></html>`;

declare global {
  interface Window {
    inpspy: typeof import("../src/index.js");
    fastClicks?: number;
    observers: number;
    app: { mount(): void; unmount(): void; interactions(): InpInteraction[] };
  }
}

describe.skipIf(!browserPath)("in a real browser (Edge)", () => {
  let server: Served;
  let browser: Browser;
  let page: Page;
  const logs: string[] = [];

  const shadowCount = (selector: string) =>
    page.evaluate((s) => document.querySelector("inpspy-overlay")?.shadowRoot?.querySelectorAll(s).length ?? 0, selector);
  const shadowText = (selector: string) =>
    page.evaluate((s) => document.querySelector("inpspy-overlay")?.shadowRoot?.querySelector(s)?.textContent ?? null, selector);
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  beforeAll(async () => {
    server = await serve({
      "/index.html": { type: HTML, body: PAGE },
      "/slow-vendor.js": { type: JS, body: SLOW_VENDOR },
      "/inpspy.js": { type: JS, body: await bundle("../src/index.ts", "esm") },
      "/react.html": { type: HTML, body: REACT_PAGE },
      "/react-app.js": { type: JS, body: await bundle("./fixtures/react-app.tsx") },
    });
    browser = await puppeteer.launch({ executablePath: browserPath!, headless: true, args: ["--no-first-run"] });
    await browser.defaultBrowserContext().overridePermissions(server.url, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
    page = await browser.newPage();
    await page.setViewport({ width: 1100, height: 800 });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => logs.push(m.text()));
    await page.goto(server.url);
    await page.waitForFunction(() => typeof window.inpspy?.start === "function");
    expect(errors).toEqual([]);
  }, 60_000);

  afterAll(async () => {
    // On Windows, closing Edge can occasionally hang; don't let that fail the run.
    await Promise.race([browser?.close().catch(() => {}), wait(10_000)]);
    browser?.process()?.kill();
    await server?.close();
  }, 30_000);

  it("loads as a plain ES module and detects Event Timing and Long Animation Frames", async () => {
    const support = await page.evaluate(() => window.inpspy.getSupport());
    expect(support).toEqual({ eventTiming: true, longAnimationFrames: true });
    expect(await page.evaluate(() => window.inpspy.isRunning())).toBe(false);
  });

  it("records a slow click with phases, target and the third-party script, and shows a toast", async () => {
    await page.evaluate(() => {
      window.inpspy.start({ toastDuration: 0 });
    });
    expect(await page.$("inpspy-overlay")).not.toBeNull();
    expect(await shadowCount(".toast")).toBe(0);

    await page.click("#slow");
    await page.waitForFunction(() => window.inpspy.getInteractions().some((i) => i.duration >= 250), { timeout: 10_000 });
    const all = await page.evaluate(() => window.inpspy.getInteractions());
    const slow = all.find((i) => i.duration >= 250)!;
    console.log(`[measured] slow click: ${JSON.stringify(slow, null, 1)}`);

    expect(slow.duration).toBeGreaterThanOrEqual(250);
    expect(slow.duration).toBeLessThan(2000);
    expect(["needs-improvement", "poor"]).toContain(slow.rating);
    expect(slow.type).toBe("pointer");
    expect(slow.events).toContain("click");
    expect(slow.target).toBe("button#slow");
    expect(slow.targetText).toBe("Slow button");
    const { inputDelay, processing, presentationDelay } = slow.phases;
    expect(inputDelay + processing + presentationDelay).toBeCloseTo(slow.duration, 0);
    // The busy-wait is in the click handler, so it is processing time.
    expect(processing).toBeGreaterThanOrEqual(250);
    expect(inputDelay).toBeGreaterThanOrEqual(0);
    expect(presentationDelay).toBeGreaterThanOrEqual(0);

    expect(slow.attribution).toBe("loaf");
    const script = slow.scripts[0]!;
    expect(script.url).toBe(`${server.otherOrigin}slow-vendor.js`);
    expect(script.thirdParty).toBe(true);
    expect(script.duration).toBeGreaterThanOrEqual(250);
    expect(script.invokerType).toBe("event-listener");

    await page.waitForFunction(
      () => (document.querySelector("inpspy-overlay")?.shadowRoot?.querySelectorAll(".toast").length ?? 0) === 1,
      { timeout: 5000 },
    );
    const toast = (await shadowText(".toast"))!;
    expect(toast).toContain("button#slow");
    expect(toast).toContain("slow-vendor.js");
    expect(toast).toContain("third-party");
    expect(toast).toContain("click handler");
    expect(toast).toMatch(/\d+ ms/);
    // The page's own document is untouched apart from the host element.
    expect(await page.evaluate(() => document.querySelectorAll("style").length)).toBe(1);

    // One grouped console report for the slow click.
    expect(logs.some((l) => l.includes("inpspy") && l.includes("button#slow"))).toBe(true);
  });

  it("does not toast a fast click", async () => {
    const before = await page.evaluate(() => window.inpspy.getInteractions().length);
    await page.click(".fast");
    await page.waitForFunction(() => window.fastClicks === 1);
    await wait(800);
    expect(await shadowCount(".toast")).toBe(1);
    const fast = (await page.evaluate(() => window.inpspy.getInteractions())).slice(before);
    // A fast click is usually below the 40 ms durationThreshold and not recorded at all.
    for (const i of fast) expect(i.duration).toBeLessThan(200);
  });

  it("measures key presses as keyboard interactions", async () => {
    await page.focus("#slow");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => window.inpspy.getInteractions().some((i) => i.type === "keyboard" && i.duration >= 250), { timeout: 10_000 });
    const key = (await page.evaluate(() => window.inpspy.getInteractions())).find((i) => i.type === "keyboard")!;
    expect(key.events).toContain("keydown");
    expect(key.target).toBe("button#slow");
    expect(key.scripts[0]?.url).toContain("slow-vendor.js");
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  });

  it("names the target even when the handler removed the element", async () => {
    await page.click(".remove-me");
    await page.waitForFunction(() => window.inpspy.getInteractions().some((i) => i.target.includes("remove-me")), { timeout: 10_000 });
    const removed = (await page.evaluate(() => window.inpspy.getInteractions())).find((i) => i.target.includes("remove-me"))!;
    expect(removed.target).toBe("section#cart button.remove-me");
    expect(removed.targetText).toBe("Remove item");
    expect(removed.duration).toBeGreaterThanOrEqual(200);
    expect(await page.$(".remove-me")).toBeNull();
  });

  it("opens the panel without recording its own clicks, and copies a Markdown report", async () => {
    const before = await page.evaluate(() => window.inpspy.getInteractions().length);
    await page.click("inpspy-overlay >>> .launcher");
    expect(await page.evaluate(() => document.querySelector("inpspy-overlay")!.shadowRoot!.querySelector<HTMLElement>(".panel")!.hidden)).toBe(false);
    expect(await shadowText(".launcher")).toMatch(/INP \d+ ms/);
    expect(await shadowText(".panel .list")).toContain("button#slow");
    // Focus stays where the user put it (the launcher), nothing else grabbed it.
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("INPSPY-OVERLAY");

    await page.click("inpspy-overlay >>> .copy");
    await page.waitForFunction(() => document.querySelector("inpspy-overlay")?.shadowRoot?.querySelector(".copy")?.textContent === "Copied", {
      timeout: 5000,
    });
    // The Windows clipboard stores CRLF line endings.
    const copied = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n");
    expect(copied).toContain("## inpspy report");
    expect(copied).toContain("`button#slow`");
    expect(copied).toContain("slow-vendor.js");
    expect(copied).toContain("(third-party)");
    expect(copied).toBe(await page.evaluate(() => window.inpspy.getReport()));

    await wait(400);
    const own = (await page.evaluate(() => window.inpspy.getInteractions())).slice(before);
    expect(own.filter((i) => i.target.includes("inpspy") || i.target.includes("removed"))).toEqual([]);

    // Escape closes the panel.
    await page.keyboard.press("Escape");
    expect(await page.evaluate(() => document.querySelector("inpspy-overlay")!.shadowRoot!.querySelector<HTMLElement>(".panel")!.hidden)).toBe(true);

    const json = JSON.parse(await page.evaluate(() => window.inpspy.getReport("json")));
    expect(json.inp).toBeGreaterThanOrEqual(250);
    expect(json.loafSupported).toBe(true);
  });

  it("stop() removes the overlay and the observers", async () => {
    // start() again replaces the running session (one overlay); keep its stop function this time.
    await page.evaluate(() => {
      (window as unknown as { stop: () => void }).stop = window.inpspy.start({ toastDuration: 0 });
    });
    expect(await page.$$eval("inpspy-overlay", (n) => n.length)).toBe(1);
    await wait(500);
    await page.evaluate(() => (window as unknown as { stop: () => void }).stop());
    expect(await page.$("inpspy-overlay")).toBeNull();
    expect(await page.evaluate(() => window.inpspy.isRunning())).toBe(false);

    // Data stays readable after stop(), but nothing new is recorded.
    const count = await page.evaluate(() => window.inpspy.getInteractions().length);
    await page.click("#slow");
    await wait(1000);
    expect(await page.evaluate(() => window.inpspy.getInteractions().length)).toBe(count);
    expect(await page.$("inpspy-overlay")).toBeNull();
  });

  it("without Long Animation Frames, still measures and says attribution is unavailable", async () => {
    const other = await browser.newPage();
    await other.goto(server.url);
    await other.waitForFunction(() => typeof window.inpspy?.start === "function");
    const calls = await other.evaluate(() => {
      const types = PerformanceObserver.supportedEntryTypes.filter((t) => t !== "long-animation-frame");
      Object.defineProperty(PerformanceObserver, "supportedEntryTypes", { get: () => types });
      const got: string[] = [];
      window.inpspy.start({ toastDuration: 0, console: false, onInteraction: (i) => got.push(i.target) });
      (window as unknown as { got: string[] }).got = got;
      return window.inpspy.getSupport();
    });
    expect(calls).toEqual({ eventTiming: true, longAnimationFrames: false });
    await other.click("#slow");
    await other.waitForFunction(() => window.inpspy.getInteractions().some((i) => i.duration >= 250), { timeout: 10_000 });
    const slow = (await other.evaluate(() => window.inpspy.getInteractions())).find((i) => i.duration >= 250)!;
    expect(slow.attribution).toBe("unsupported");
    expect(slow.scripts).toEqual([]);
    expect(await other.evaluate(() => (window as unknown as { got: string[] }).got)).toContain("button#slow");
    await other.waitForFunction(() => document.querySelector("inpspy-overlay")?.shadowRoot?.querySelector(".toast") != null);
    const toast = await other.evaluate(() => document.querySelector("inpspy-overlay")!.shadowRoot!.querySelector(".toast")!.textContent);
    expect(toast).toContain("Script attribution needs Long Animation Frames (Chromium 123+)");
    expect(await other.evaluate(() => window.inpspy.getReport())).toContain("not available (needs the Long Animation Frames API");
    await other.close();
  });

  it("<InpSpy /> in Strict Mode runs one session and cleans up on unmount", async () => {
    const errors: string[] = [];
    const react = await browser.newPage();
    react.on("pageerror", (e) => errors.push(String(e)));
    await react.goto(`${server.url}react.html`);
    await react.waitForFunction(() => typeof window.app === "object");

    await react.evaluate(() => window.app.mount());
    await react.waitForFunction(() => document.querySelectorAll("inpspy-overlay").length === 1);
    await wait(100);
    expect(await react.$$eval("inpspy-overlay", (n) => n.length)).toBe(1);
    // Strict Mode mounted, unmounted and mounted again: event + long-animation-frame observers, once.
    expect(await react.evaluate(() => window.observers)).toBe(2);

    await react.click("#slow");
    await react.waitForFunction(() => window.app.interactions().some((i) => i.duration >= 250), { timeout: 10_000 });
    await react.waitForFunction(
      () => (document.querySelector("inpspy-overlay")?.shadowRoot?.querySelectorAll(".toast").length ?? 0) >= 1,
    );
    await wait(300);
    expect(await react.evaluate(() => document.querySelector("inpspy-overlay")!.shadowRoot!.querySelectorAll(".toast").length)).toBe(1);
    expect((await react.evaluate(() => window.app.interactions())).filter((i) => i.duration >= 250)).toHaveLength(1);

    await react.evaluate(() => window.app.unmount());
    expect(await react.$("inpspy-overlay")).toBeNull();
    expect(await react.evaluate(() => window.observers)).toBe(0);
    expect(errors).toEqual([]);
    await react.close();
  });
});
