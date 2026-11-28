import { RATING_LABEL, invokerLabel, ms, rate, scriptName } from "./core.js";
import type { InpInteraction, Position } from "./types.js";

/* The on-page overlay. Everything lives in a shadow root on <inpspy-overlay>, so page CSS can't reach it
   and its CSS can't leak out. It never moves focus on its own. */

export interface OverlayState {
  interactions: readonly InpInteraction[];
  inp: number | null;
  interactionCount: number;
  durationThreshold: number;
  eventTimingSupported: boolean;
  loafSupported: boolean;
}

export interface OverlayOptions {
  position: Position;
  toastDuration: number;
  getState(): OverlayState;
  getReport(): string;
  onClear(): void;
}

export interface Overlay {
  host: HTMLElement;
  toast(interaction: InpInteraction): void;
  refresh(): void;
  clearToasts(): void;
  /** True when the event came from inside the overlay. */
  contains(node: unknown): boolean;
  destroy(): void;
}

const CSS = `
:host{all:initial}
*{box-sizing:border-box}
.root{position:fixed;z-index:2147483647;display:flex;flex-direction:column;align-items:flex-end;gap:8px;max-width:calc(100vw - 24px);width:380px;pointer-events:none;
  font:13px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--fg);
  --bg:#ffffff;--fg:#0f172a;--muted:#64748b;--line:#e2e8f0;--soft:#f1f5f9;--code:#334155;
  --good:#0a8f4e;--ni:#d97706;--poor:#dc2626;--in:#8b5cf6;--pr:#3b82f6;--pd:#14b8a6;--tp:#b45309;--tpbg:#fef3c7;--shadow:0 10px 30px rgba(15,23,42,.16),0 2px 6px rgba(15,23,42,.08)}
@media (prefers-color-scheme:dark){.root{--bg:#0f172a;--fg:#e2e8f0;--muted:#94a3b8;--line:#1e293b;--soft:#1e293b;--code:#cbd5e1;--good:#34d399;--ni:#fbbf24;--poor:#f87171;--tp:#fcd34d;--tpbg:#422006;--shadow:0 10px 30px rgba(0,0,0,.5)}}
.bottom-right{right:12px;bottom:12px}
.bottom-left{left:12px;bottom:12px;align-items:flex-start}
.top-right{right:12px;top:12px;flex-direction:column-reverse}
.top-left{left:12px;top:12px;flex-direction:column-reverse;align-items:flex-start}
.toasts{display:flex;flex-direction:column;gap:8px;width:100%}
.top-right .toasts,.top-left .toasts{flex-direction:column-reverse}
.card{pointer-events:auto;background:var(--bg);border:1px solid var(--line);border-left:4px solid var(--rc);border-radius:12px;padding:10px 12px;box-shadow:var(--shadow);width:100%}
.good{--rc:var(--good)}.needs-improvement{--rc:var(--ni)}.poor{--rc:var(--poor)}.none{--rc:var(--muted)}
@media (prefers-reduced-motion:no-preference){.toast{animation:in .18s ease-out}}
@keyframes in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
.head{display:flex;align-items:center;gap:8px}
.ms{font-weight:700;font-size:15px;color:var(--rc);font-variant-numeric:tabular-nums}
.what{color:var(--muted);flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.target{margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
code{font:12px/1.4 ui-monospace,"Cascadia Mono",Menlo,Consolas,monospace;color:var(--code);background:var(--soft);border-radius:4px;padding:1px 4px}
.text{color:var(--muted)}
.bar{display:flex;height:6px;border-radius:3px;overflow:hidden;margin-top:8px;background:var(--soft)}
.bar i{display:block;height:100%;min-width:2px}
.in{background:var(--in)}.pr{background:var(--pr)}.pd{background:var(--pd)}
.phases{display:flex;flex-wrap:wrap;gap:2px 12px;margin-top:5px;color:var(--muted);font-size:12px;font-variant-numeric:tabular-nums}
.phases b{color:var(--fg);font-weight:600}
.sw{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:5px;vertical-align:0}
ul{list-style:none;margin:6px 0 0;padding:0}
.scripts li{font-size:12px;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.scripts .d{font-weight:600;font-variant-numeric:tabular-nums}
.tp{display:inline-block;background:var(--tpbg);color:var(--tp);font-weight:600;font-size:11px;border-radius:4px;padding:0 5px;margin-left:2px}
.note{margin:6px 0 0;color:var(--muted);font-size:12px}
button{font:inherit;color:inherit;cursor:pointer;border-radius:8px}
button:focus-visible{outline:2px solid var(--pr);outline-offset:2px}
.x{border:0;background:transparent;color:var(--muted);font-size:16px;line-height:1;padding:2px 6px;margin:-2px -6px -2px 0}
.x:hover{color:var(--fg);background:var(--soft)}
.launcher{pointer-events:auto;display:inline-flex;align-items:center;gap:7px;border:1px solid var(--line);background:var(--bg);box-shadow:var(--shadow);border-radius:999px;padding:6px 12px;font-size:12px}
.launcher b{font-variant-numeric:tabular-nums;color:var(--rc)}
.dot{width:8px;height:8px;border-radius:50%;background:var(--rc)}
.count{color:var(--muted)}
.panel{pointer-events:auto;background:var(--bg);border:1px solid var(--line);border-radius:14px;box-shadow:var(--shadow);width:100%;max-height:min(70vh,560px);display:flex;flex-direction:column;overflow:hidden}
.panel[hidden]{display:none}
.ph{padding:12px 14px 10px;border-bottom:1px solid var(--line)}
.ph-top{display:flex;align-items:center;gap:8px}
.title{font-weight:700;font-size:14px;flex:1}
.big{font-size:22px;font-weight:800;color:var(--rc);font-variant-numeric:tabular-nums;letter-spacing:-.3px}
.sub{color:var(--muted);font-size:12px}
.actions{display:flex;gap:6px;margin-top:8px}
.btn{border:1px solid var(--line);background:var(--soft);padding:4px 10px;font-size:12px;font-weight:600}
.btn:hover{border-color:var(--muted)}
.list{list-style:none;overflow:auto;padding:8px 10px 10px;margin:0;display:flex;flex-direction:column;gap:8px}
.list .card{box-shadow:none}
.empty{color:var(--muted);padding:14px;text-align:center}
.legend{display:flex;gap:12px;padding:8px 14px;border-top:1px solid var(--line);color:var(--muted);font-size:11px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
`;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function eventLabel(i: InpInteraction): string {
  const named = ["click", "keydown", "keyup", "pointerup", "pointerdown", "keypress"];
  return named.find((n) => i.events.includes(n)) ?? i.events[0] ?? i.type;
}

function phaseBar(i: InpInteraction): HTMLElement {
  const bar = el("div", "bar");
  bar.setAttribute("aria-hidden", "true");
  const total = Math.max(i.duration, 1);
  const parts: [string, number][] = [
    ["in", i.phases.inputDelay],
    ["pr", i.phases.processing],
    ["pd", i.phases.presentationDelay],
  ];
  for (const [cls, value] of parts) {
    const seg = el("i", cls);
    seg.style.width = `${(value / total) * 100}%`;
    bar.append(seg);
  }
  return bar;
}

function phaseText(i: InpInteraction): HTMLElement {
  const row = el("div", "phases");
  const parts: [string, string, number][] = [
    ["in", "Input delay", i.phases.inputDelay],
    ["pr", "Processing", i.phases.processing],
    ["pd", "Presentation", i.phases.presentationDelay],
  ];
  for (const [cls, label, value] of parts) {
    const span = el("span");
    span.append(el("i", `sw ${cls}`), `${label} `, el("b", undefined, ms(value)));
    row.append(span);
  }
  return row;
}

function card(i: InpInteraction, state: OverlayState, toast: boolean, onClose?: () => void): HTMLElement {
  const root = el("div", `card ${i.rating}${toast ? " toast" : ""}`);
  root.dataset.interaction = String(i.id);
  const head = el("div", "head");
  head.append(el("span", "ms", ms(i.duration)), el("span", "what", `${eventLabel(i)} · ${RATING_LABEL[i.rating]}`));
  if (onClose) {
    const x = el("button", "x", "×");
    x.type = "button";
    x.setAttribute("aria-label", "Dismiss");
    x.addEventListener("click", onClose);
    head.append(x);
  }
  const target = el("div", "target");
  target.append(el("code", undefined, i.target));
  if (i.targetText) target.append(" ", el("span", "text", `“${i.targetText}”`));
  root.append(head, target, phaseBar(i), phaseText(i));

  if (i.attribution === "unsupported") {
    if (toast) root.append(el("p", "note", "Script attribution needs Long Animation Frames (Chromium 123+)."));
  } else if (i.scripts.length > 0) {
    const list = el("ul", "scripts");
    for (const s of i.scripts.slice(0, 3)) {
      const li = el("li");
      li.title = `${s.url || "inline or unknown script"}${s.functionName ? ` · ${s.functionName}()` : ""} · ${s.invoker}`;
      li.append(el("span", "d", ms(s.duration)), ` · ${scriptName(s.url)}`);
      if (s.thirdParty) li.append(" ", el("span", "tp", "third-party"));
      li.append(` · ${s.functionName ? `${s.functionName}() · ` : ""}${invokerLabel(s)}`);
      list.append(li);
    }
    root.append(list);
  } else if (state.loafSupported) {
    root.append(
      el(
        "p",
        "note",
        i.attribution === "none" ? "No long animation frame overlapped this interaction." : "No script ran 5 ms or more: the time went into rendering.",
      ),
    );
  }
  return root;
}

export function createOverlay(options: OverlayOptions): Overlay {
  const host = document.createElement("inpspy-overlay");
  host.setAttribute("data-inpspy", "");
  host.style.cssText = "all:initial !important;position:fixed !important;z-index:2147483647 !important;";
  const shadow = host.attachShadow({ mode: "open" });

  const sheetSupported = "adoptedStyleSheets" in shadow && typeof CSSStyleSheet !== "undefined" && "replaceSync" in CSSStyleSheet.prototype;
  if (sheetSupported) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    shadow.adoptedStyleSheets = [sheet];
  } else {
    shadow.append(el("style", undefined, CSS));
  }

  const root = el("div", `root ${options.position}`);
  const toasts = el("div", "toasts");
  toasts.setAttribute("role", "region");
  toasts.setAttribute("aria-label", "inpspy: slow interactions");
  const live = el("div", "sr");
  live.setAttribute("aria-live", "polite");

  const panel = el("section", "panel");
  panel.id = "inpspy-panel";
  panel.hidden = true;
  panel.setAttribute("aria-label", "inpspy: interactions");
  const ph = el("div", "ph");
  const phTop = el("div", "ph-top");
  const title = el("div", "title", "inpspy");
  const close = el("button", "x", "×");
  close.type = "button";
  close.setAttribute("aria-label", "Close panel");
  phTop.append(title, close);
  const summary = el("div");
  const big = el("span", "big");
  const sub = el("div", "sub");
  summary.append(big, " ", el("span", "sub", "page INP estimate"));
  const actions = el("div", "actions");
  const copy = el("button", "btn copy", "Copy report");
  copy.type = "button";
  const clear = el("button", "btn clear", "Clear");
  clear.type = "button";
  actions.append(copy, clear);
  const notes = el("div");
  ph.append(phTop, summary, sub, notes, actions);
  const list = el("ol", "list");
  list.setAttribute("aria-label", "Recorded interactions, newest first");
  const legend = el("div", "legend");
  for (const [cls, label] of [
    ["in", "input delay"],
    ["pr", "processing"],
    ["pd", "presentation delay"],
  ] as const) {
    const span = el("span");
    span.append(el("i", `sw ${cls}`), label);
    legend.append(span);
  }
  panel.append(ph, list, legend);

  const launcher = el("button", "launcher");
  launcher.type = "button";
  launcher.setAttribute("aria-expanded", "false");
  launcher.setAttribute("aria-controls", panel.id);
  const dot = el("span", "dot");
  const launcherValue = el("b");
  const launcherCount = el("span", "count");
  launcher.append(dot, "INP ", launcherValue, launcherCount);

  root.append(toasts, panel, launcher, live);
  shadow.append(root);
  (document.body ?? document.documentElement).append(host);

  const timers = new Set<ReturnType<typeof setTimeout>>();

  function setOpen(open: boolean): void {
    panel.hidden = !open;
    launcher.setAttribute("aria-expanded", String(open));
    if (open) refresh();
  }

  function refresh(): void {
    const state = options.getState();
    const rating = state.inp === null ? "none" : rate(state.inp);
    launcher.className = `launcher ${rating}`;
    launcherValue.textContent = state.inp === null ? "–" : ms(state.inp);
    launcherCount.textContent = ` · ${state.interactionCount}`;
    launcher.title = "inpspy: open the interactions panel";
    launcher.setAttribute(
      "aria-label",
      `inpspy: page INP ${state.inp === null ? "not measured yet" : ms(state.inp)}, ${state.interactionCount} interactions. Show details.`,
    );
    if (panel.hidden) return;
    summary.className = rating;
    big.textContent = state.inp === null ? "–" : ms(state.inp);
    sub.textContent =
      state.inp === null
        ? `No interaction at or above ${state.durationThreshold} ms yet. Click around.`
        : `${RATING_LABEL[rate(state.inp)]} · ${state.interactionCount} interaction${state.interactionCount === 1 ? "" : "s"} · ${state.interactions.length} recorded (≥ ${state.durationThreshold} ms)`;
    notes.replaceChildren();
    if (!state.eventTimingSupported) {
      notes.append(el("p", "note", "This browser has no Event Timing API, so interactions can't be measured. Use a Chromium browser."));
    } else if (!state.loafSupported) {
      notes.append(el("p", "note", "Script attribution needs the Long Animation Frames API (Chromium 123+)."));
    }
    list.replaceChildren();
    if (state.interactions.length === 0) {
      list.append(el("li", "empty", "Nothing recorded yet."));
    } else {
      for (const i of [...state.interactions].reverse()) {
        const li = el("li");
        li.append(card(i, state, false));
        list.append(li);
      }
    }
  }

  function removeToast(node: HTMLElement): void {
    node.remove();
  }

  function toast(i: InpInteraction): void {
    const state = options.getState();
    let node: HTMLElement;
    const dismiss = () => removeToast(node);
    node = card(i, state, true, dismiss);
    toasts.append(node);
    while (toasts.children.length > 3) toasts.firstElementChild?.remove();
    live.textContent = `Slow interaction: ${ms(i.duration)} ${eventLabel(i)} on ${i.target}`;
    if (options.toastDuration > 0) {
      let remaining = options.toastDuration;
      let started = Date.now();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const arm = () => {
        started = Date.now();
        timer = setTimeout(() => {
          timers.delete(timer!);
          removeToast(node);
        }, remaining);
        timers.add(timer);
      };
      const pause = () => {
        if (timer === undefined) return;
        clearTimeout(timer);
        timers.delete(timer);
        timer = undefined;
        remaining = Math.max(1000, remaining - (Date.now() - started));
      };
      const resume = () => {
        if (timer === undefined && node.isConnected && !node.matches(":hover") && !node.contains(shadow.activeElement)) arm();
      };
      node.addEventListener("mouseenter", pause);
      node.addEventListener("focusin", pause);
      node.addEventListener("mouseleave", resume);
      node.addEventListener("focusout", () => setTimeout(resume, 0));
      arm();
    }
  }

  launcher.addEventListener("click", () => setOpen(panel.hidden));
  close.addEventListener("click", () => {
    setOpen(false);
    launcher.focus();
  });
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      setOpen(false);
      launcher.focus();
    }
  });
  clear.addEventListener("click", () => {
    options.onClear();
    toasts.replaceChildren();
    refresh();
  });
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  copy.addEventListener("click", () => {
    const text = options.getReport();
    const done = (ok: boolean) => {
      copy.textContent = ok ? "Copied" : "Copy failed";
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => (copy.textContent = "Copy report"), 2000);
    };
    const fallback = () => done(copyWithTextarea(text, shadow));
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => done(true), fallback);
    else fallback();
  });

  refresh();

  return {
    host,
    toast,
    refresh,
    clearToasts: () => toasts.replaceChildren(),
    contains: (node) => node === host || (node instanceof Node && (host.contains(node) || shadow.contains(node))),
    destroy() {
      for (const t of timers) clearTimeout(t);
      timers.clear();
      clearTimeout(copyTimer);
      host.remove();
    },
  };
}

/** Clipboard fallback for pages without the async Clipboard API. Puts focus back where it was. */
function copyWithTextarea(text: string, shadow: ShadowRoot): boolean {
  const previous = (shadow.activeElement ?? document.activeElement) as HTMLElement | null;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.cssText = "position:fixed;opacity:0;pointer-events:none;left:0;top:0";
  shadow.append(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  previous?.focus?.();
  return ok;
}
