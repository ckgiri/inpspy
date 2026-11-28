// Renders assets/demo.png from a REAL run in headless Edge: a small store page whose "Add to cart"
// button is slowed down by a fake third-party script (vendor-widget.js, served from another origin).
// inpspy is the built dist/index.js, loaded as a plain ES module. All numbers in the image are measured.
// Usage: npm run build && node scripts/screenshots.mjs
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";

const PKG = new URL("../", import.meta.url);
const require = createRequire(new URL("package.json", PKG));
const puppeteer = require("puppeteer-core");
const sharp = require("sharp");
const EDGE = process.env.BROWSER_PATH ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const DIST = readFileSync(new URL("dist/index.js", PKG), "utf8");

// ---------- The demo store ----------
const HEADPHONES = `<svg viewBox="0 0 200 200" width="230" height="230" aria-hidden="true">
<path d="M40 112V96a60 60 0 0 1 120 0v16" fill="none" stroke="#1e1b4b" stroke-width="12" stroke-linecap="round"/>
<rect x="26" y="104" width="38" height="62" rx="16" fill="#4f46e5"/><rect x="136" y="104" width="38" height="62" rx="16" fill="#4f46e5"/>
<rect x="36" y="114" width="18" height="42" rx="8" fill="#a5b4fc"/><rect x="146" y="114" width="18" height="42" rx="8" fill="#a5b4fc"/></svg>`;

const STORE = (vendorOrigin) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Aurora Wireless · Lumen</title>
<style>
*{box-sizing:border-box}
body{margin:0;font:15px/1.5 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;color:#0f172a;background:#f8fafc}
nav{display:flex;align-items:center;gap:28px;padding:16px 40px;background:#fff;border-bottom:1px solid #e2e8f0}
.logo{font-weight:800;font-size:20px;letter-spacing:-.4px}.logo span{color:#4f46e5}
nav a{color:#475569;text-decoration:none}
.cart{margin-left:auto;display:flex;align-items:center;gap:8px;font-weight:600}
.cart b{background:#4f46e5;color:#fff;border-radius:999px;min-width:22px;height:22px;display:inline-grid;place-items:center;font-size:12px}
main{display:flex;gap:40px;padding:36px 40px;max-width:900px}
.media{width:340px;height:340px;border-radius:20px;background:linear-gradient(140deg,#e0e7ff,#fae8ff);display:grid;place-items:center;flex:none}
.crumbs{color:#64748b;font-size:13px}
h1{margin:6px 0 4px;font-size:28px;letter-spacing:-.5px}
.stars{color:#f59e0b;letter-spacing:2px}.reviews{color:#64748b;font-size:13px;margin-left:6px}
.price{font-size:26px;font-weight:700;margin:12px 0 6px}
p{color:#475569;margin:0 0 16px;max-width:400px}
.swatches{display:flex;gap:10px;margin-bottom:22px}
.swatch{width:30px;height:30px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1px #cbd5e1;cursor:pointer}
.swatch.on{box-shadow:0 0 0 2px #4f46e5}
#add-to-cart{background:#0f172a;color:#fff;border:0;border-radius:12px;padding:14px 34px;font:600 16px inherit;font-family:inherit;cursor:pointer}
.ship{color:#15803d;font-size:13px;margin-top:12px}
</style></head><body>
<nav><div class="logo">lumen<span>.</span></div><a href="#">Headphones</a><a href="#">Speakers</a><a href="#">Deals</a>
<div class="cart">Cart <b id="count">1</b></div></nav>
<main id="product">
  <div class="media">${HEADPHONES}</div>
  <div>
    <div class="crumbs">Headphones / Wireless</div>
    <h1>Aurora Wireless</h1>
    <div><span class="stars">★★★★★</span><span class="reviews">4.8 · 1,204 reviews</span></div>
    <div class="price">$129.00</div>
    <p>Over-ear noise cancelling headphones with 40-hour battery life and a soft memory-foam fit.</p>
    <div class="swatches">
      <button class="swatch on" aria-label="Indigo" style="background:#4f46e5"></button>
      <button class="swatch" aria-label="Rose" style="background:#f472b6"></button>
      <button class="swatch" aria-label="Graphite" style="background:#334155"></button>
    </div>
    <button id="add-to-cart" class="btn primary">Add to cart</button>
    <div class="ship">✓ Free shipping · arrives Thursday</div>
  </div>
</main>
<script src="/app.js"></script>
<script src="${vendorOrigin}vendor-widget.js"></script>
<script type="module">
  import * as inpspy from "/inpspy.js";
  window.inpspy = inpspy;
</script>
</body></html>`;

// First-party code: a little work per click (picking a colour re-renders the gallery, adding updates the cart).
const APP = `const busy = (ms) => { const end = performance.now() + ms; while (performance.now() < end) {} };
document.querySelectorAll(".swatch").forEach((s) => s.addEventListener("click", function selectColor() {
  document.querySelectorAll(".swatch").forEach((x) => x.classList.toggle("on", x === s));
  busy(70);
}));
document.getElementById("add-to-cart").addEventListener("click", function addToCart() {
  // Nothing visible changes here on purpose: in headless Edge, repainting the nav after a long task
  // can stall the next frame for a second or more (or Event Timing reports nothing at all), which
  // would show up as a fake presentation delay. Real browsers don't do that.
  busy(45);
});`;

// The "third-party" widget: tracks the click and builds a recommendation payload, synchronously.
const VENDOR = `(function () {
  document.getElementById("add-to-cart").addEventListener("click", function trackAddToCart() {
    const end = performance.now() + 280;
    let payload = 0;
    while (performance.now() < end) payload += Math.random();
    window.__vendorPayload = payload;
  });
})();`;

const files = {
  "/app.js": { type: "text/javascript", body: APP },
  "/vendor-widget.js": { type: "text/javascript", body: VENDOR },
  "/inpspy.js": { type: "text/javascript", body: DIST },
};
let pageOrigin = "";
let vendorOrigin = "";
const server = createServer((req, res) => {
  const path = (req.url ?? "/").split("?")[0];
  if (path === "/") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(STORE(vendorOrigin));
    return;
  }
  const file = files[path];
  if (!file) return void res.writeHead(404).end();
  res.writeHead(200, { "content-type": `${file.type}; charset=utf-8`, "cache-control": "no-store" }).end(file.body);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const { port } = server.address();
pageOrigin = `http://localhost:${port}/`;
vendorOrigin = `http://127.0.0.1:${port}/`;

const browser = await puppeteer.launch({ executablePath: EDGE, headless: true, args: ["--no-first-run"] });
try {
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.error("pageerror:", String(e)));
  await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await page.goto(pageOrigin);
  await page.waitForFunction(() => typeof window.inpspy?.start === "function");
  await page.evaluate(() => window.inpspy.start({ toastDuration: 0, console: false }));

  // Real, trusted clicks.
  await page.click('.swatch[aria-label="Rose"]');
  await new Promise((r) => setTimeout(r, 600));
  await page.click("#add-to-cart");
  await page.waitForFunction(() => window.inpspy.getInteractions().some((i) => i.target === "button#add-to-cart"), { timeout: 10_000 });
  await new Promise((r) => setTimeout(r, 400));
  await page.click("inpspy-overlay >>> .launcher");
  await new Promise((r) => setTimeout(r, 300));

  const interactions = await page.evaluate(() => window.inpspy.getInteractions());
  const add = interactions.find((i) => i.target === "button#add-to-cart");
  if (!add || add.scripts.length === 0 || !add.scripts.some((s) => s.url.endsWith("vendor-widget.js") && s.thirdParty)) {
    throw new Error(`unexpected measurement: ${JSON.stringify(interactions, null, 2)}`);
  }
  console.log(JSON.stringify(interactions, null, 1));
  console.log(await page.evaluate(() => window.inpspy.getReport()));

  const shot = await page.screenshot({ type: "png" });

  // ---------- Frame it: a rounded window card on a transparent background ----------
  const framed = await browser.newPage();
  await framed.setViewport({ width: 1400, height: 1000, deviceScaleFactor: 2 });
  await framed.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;background:transparent}
#card{width:1280px;border-radius:18px;overflow:hidden;background:#fff;border:1px solid #e2e8f0;font-family:"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif}
.bar{height:46px;background:#f1f5f9;border-bottom:1px solid #e2e8f0;display:flex;align-items:center;gap:8px;padding:0 18px}
.dot{width:12px;height:12px;border-radius:50%}
.url{margin-left:18px;flex:1;max-width:560px;background:#fff;border:1px solid #e2e8f0;border-radius:999px;padding:5px 16px;font-size:14px;color:#475569}
img{display:block;width:1280px;height:800px}
</style></head><body><div id="card">
<div class="bar"><span class="dot" style="background:#f87171"></span><span class="dot" style="background:#fbbf24"></span><span class="dot" style="background:#34d399"></span>
<div class="url">localhost:${port}/aurora-wireless</div></div>
<img src="data:image/png;base64,${Buffer.from(shot).toString("base64")}"></div></body></html>`);
  await framed.waitForFunction(() => document.querySelector("img").complete);
  const card = await framed.$("#card");
  const png = await card.screenshot({ omitBackground: true });
  const out = new URL("assets/demo.png", PKG);
  await sharp(png).png({ compressionLevel: 9 }).toFile(out.pathname.replace(/^\/([A-Za-z]:)/, "$1"));
  const meta = await sharp(png).metadata();
  console.log(`assets/demo.png ${meta.width}x${meta.height}`);
} finally {
  await Promise.race([browser.close().catch(() => {}), new Promise((r) => setTimeout(r, 10_000))]);
  browser.process()?.kill();
  server.close();
}
