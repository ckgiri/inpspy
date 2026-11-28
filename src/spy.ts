import {
  RATING_LABEL,
  attributeScripts,
  describeElement,
  estimateInp,
  formatReport,
  interactionType,
  keepLongest,
  ms,
  rate,
  scriptLabel,
  summarize,
  type EventEntryLike,
  type LoafLike,
} from "./core.js";
import { createOverlay, type Overlay, type OverlayState } from "./overlay.js";
import type { InpInteraction, InpSpyOptions, Position, ReportFormat } from "./types.js";

/* The browser layer: PerformanceObservers, bookkeeping and the overlay. One session at a time. */

interface Snapshot extends EventEntryLike {
  element: Element | null;
  selector: string;
  text: string;
}

interface Resolved {
  threshold: number;
  durationThreshold: number;
  overlay: boolean;
  console: boolean;
  maxEntries: number;
  position: Position;
  toastDuration: number;
  onInteraction?: (interaction: InpInteraction) => void;
}

interface Session {
  options: Resolved;
  observers: PerformanceObserver[];
  overlay: Overlay | null;
  pending: Map<number, { entries: Snapshot[]; timer: ReturnType<typeof setTimeout> }>;
  /** Entries of recorded interactions, so a late entry can update its interaction. */
  recorded: Map<number, Snapshot[]>;
  /** Event timestamps of input inside the overlay; interactions starting then are the overlay's own. */
  overlayInputs: number[];
  loafs: LoafLike[];
  /** Targets seen while input events were dispatched, for interactions whose element was removed. */
  inputs: { time: number; name: string; selector: string; text: string }[];
  removeListeners: () => void;
  stop: () => void;
}

/** How long to wait after the last entry of an interaction before recording it (lets the LoAF entry arrive). */
const SETTLE_MS = 120;
const LOAF_BUFFER = 200;

const POSITIONS: readonly Position[] = ["bottom-right", "bottom-left", "top-right", "top-left"];

let session: Session | null = null;
let interactions: InpInteraction[] = [];
let longest: number[] = [];
let recordedCount = 0;
let durationThreshold = 40;
let loafSupported = false;
let eventTimingSupported = false;

const noop = () => {};

function inBrowser(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined" && typeof performance !== "undefined";
}

function supportedTypes(): readonly string[] {
  if (typeof PerformanceObserver === "undefined") return [];
  return PerformanceObserver.supportedEntryTypes ?? [];
}

/** Which of the browser APIs inpspy uses are available here. Both `false` on the server. */
export function getSupport(): { eventTiming: boolean; longAnimationFrames: boolean } {
  if (!inBrowser()) return { eventTiming: false, longAnimationFrames: false };
  const types = supportedTypes();
  return { eventTiming: types.includes("event"), longAnimationFrames: types.includes("long-animation-frame") };
}

function num(value: unknown, fallback: number, min = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(min, value) : fallback;
}

function resolve(options: InpSpyOptions): Resolved {
  return {
    threshold: num(options.threshold, 200),
    durationThreshold: Math.round(num(options.durationThreshold, 40, 16)),
    overlay: options.overlay !== false,
    console: options.console !== false,
    maxEntries: Math.max(1, Math.round(num(options.maxEntries, 50, 1))),
    position: POSITIONS.includes(options.position as Position) ? (options.position as Position) : "bottom-right",
    toastDuration: num(options.toastDuration, 8000),
    onInteraction: typeof options.onInteraction === "function" ? options.onInteraction : undefined,
  };
}

function interactionCount(): number {
  const count = inBrowser() ? (performance as Performance & { interactionCount?: number }).interactionCount : undefined;
  return typeof count === "number" && count >= recordedCount ? count : recordedCount;
}

function pageInp(): number | null {
  return estimateInp(longest, interactionCount());
}

function pageOrigin(): string {
  return inBrowser() ? location.origin : "";
}

/** The page's interactions recorded since `start()` (oldest first, at most `maxEntries`). */
export function getInteractions(): InpInteraction[] {
  return interactions.map((i) => ({ ...i, events: [...i.events], phases: { ...i.phases }, scripts: i.scripts.map((s) => ({ ...s })) }));
}

/** The recorded interactions as a Markdown report (default) or JSON. */
export function getReport(format: ReportFormat = "markdown"): string {
  return formatReport(
    interactions,
    {
      url: inBrowser() ? location.href : "",
      inp: pageInp(),
      interactionCount: interactionCount(),
      durationThreshold,
      loafSupported,
    },
    format,
  );
}

/** Forgets all recorded interactions (and removes toasts). Keeps observing. */
export function clear(): void {
  interactions = [];
  longest = [];
  recordedCount = 0;
  session?.recorded.clear();
  session?.overlay?.clearToasts();
  session?.overlay?.refresh();
}

function overlayState(): OverlayState {
  return {
    interactions,
    inp: pageInp(),
    interactionCount: interactionCount(),
    durationThreshold,
    eventTimingSupported,
    loafSupported,
  };
}

/** `interactionId` is missing from older DOM typings. */
type EventTiming = PerformanceEventTiming & { interactionId?: number };

function snapshot(entry: EventTiming): Snapshot {
  const node = entry.target ?? null;
  const target = node && node.nodeType === 1 ? (node as Element) : null;
  const { selector, text } = describeElement(target);
  return {
    name: entry.name,
    startTime: entry.startTime,
    duration: entry.duration,
    processingStart: entry.processingStart,
    processingEnd: entry.processingEnd,
    interactionId: entry.interactionId ?? 0,
    element: target,
    selector,
    text,
  };
}

/** Builds an interaction from its entries. The target comes from the click/key entry when there is one. */
function build(s: Session, id: number, entries: Snapshot[]): { interaction: InpInteraction; element: Element | null } | null {
  const summary = summarize(entries);
  if (!summary) return null;
  const preferred = ["click", "keydown", "pointerup", "pointerdown", "keyup"];
  const withTarget = entries.filter((e) => e.element);
  let pick: Pick<Snapshot, "element" | "selector" | "text"> =
    preferred.map((n) => withTarget.find((e) => e.name === n)).find(Boolean) ??
    (summary.main.element ? summary.main : withTarget[0]) ??
    summary.main;
  if (!pick.element) {
    // The element is gone (a handler removed it). Use what the capture listener saw during dispatch.
    const seen = preferred
      .map((n) => entries.filter((e) => e.name === n))
      .flat()
      .map((e) => s.inputs.find((i) => i.name === e.name && Math.abs(i.time - e.startTime) < 1))
      .find(Boolean);
    if (seen) pick = { element: null, selector: seen.selector, text: seen.text };
  }
  const events = [...new Set(entries.map((e) => e.name))];
  const end = summary.startTime + summary.duration;
  const scripts = loafSupported
    ? attributeScripts(summary.startTime, end, s.loafs, pageOrigin())
    : { attribution: "unsupported" as const, scripts: [] };
  return {
    element: pick.element,
    interaction: {
      id,
      type: interactionType(events),
      events,
      startTime: summary.startTime,
      duration: summary.duration,
      rating: rate(summary.duration),
      phases: summary.phases,
      target: pick.selector,
      targetText: pick.text,
      scripts: scripts.scripts,
      attribution: scripts.attribution,
      url: location.href,
    },
  };
}

function isOwnInteraction(s: Session, entries: Snapshot[]): boolean {
  if (s.overlay && entries.some((e) => e.element && s.overlay!.contains(e.element))) return true;
  return entries.some((e) => s.overlayInputs.some((t) => Math.abs(t - e.startTime) < 1));
}

function logToConsole(i: InpInteraction, element: Element | null): void {
  const color = i.rating === "poor" ? "#dc2626" : i.rating === "needs-improvement" ? "#d97706" : "#0a8f4e";
  const event = i.events.includes("click") ? "click" : i.events[0];
  console.groupCollapsed(
    `%cinpspy%c ${ms(i.duration)} ${event} on ${i.target}${i.targetText ? ` "${i.targetText}"` : ""} (${RATING_LABEL[i.rating]})`,
    `background:${color};color:#fff;border-radius:3px;padding:1px 5px;font-weight:bold`,
    `color:${color};font-weight:bold`,
  );
  console.log(
    `Input delay ${ms(i.phases.inputDelay)} · processing ${ms(i.phases.processing)} · presentation delay ${ms(i.phases.presentationDelay)}`,
  );
  if (element) console.log("Target:", element);
  if (i.attribution === "unsupported") {
    console.log("Scripts: not available (needs the Long Animation Frames API, Chromium 123+)");
  } else if (i.scripts.length === 0) {
    console.log(i.attribution === "none" ? "Scripts: no long animation frame overlapped" : "Scripts: none ran 5 ms or more (rendering work)");
  } else {
    console.log("Scripts:");
    for (const script of i.scripts.slice(0, 5)) console.log(`  ${scriptLabel(script)}`, script.url ? `\n  ${script.url}` : "");
  }
  console.groupEnd();
}

function record(s: Session, id: number, entries: Snapshot[]): void {
  if (session !== s || isOwnInteraction(s, entries)) return;
  const built = build(s, id, entries);
  if (!built) return;
  const { interaction, element } = built;
  s.recorded.set(id, entries);
  interactions.push(interaction);
  if (interactions.length > s.options.maxEntries) {
    for (const old of interactions.splice(0, interactions.length - s.options.maxEntries)) s.recorded.delete(old.id);
  }
  keepLongest(longest, interaction.duration);
  recordedCount++;
  const slow = interaction.duration >= s.options.threshold;
  if (slow && s.options.console) logToConsole(interaction, element);
  if (slow) s.overlay?.toast(interaction);
  s.overlay?.refresh();
  try {
    s.options.onInteraction?.({ ...interaction });
  } catch (error) {
    console.error("inpspy: onInteraction threw", error);
  }
}

/** A late entry for an interaction that was already recorded: update it in place if it changes the numbers. */
function update(s: Session, id: number, entry: Snapshot): void {
  const entries = s.recorded.get(id)!;
  entries.push(entry);
  const index = interactions.findIndex((i) => i.id === id);
  if (index < 0) return;
  const built = build(s, id, entries);
  if (!built || built.interaction.duration <= interactions[index]!.duration) return;
  interactions[index] = built.interaction;
  keepLongest(longest, built.interaction.duration);
  s.overlay?.refresh();
}

/** A LoAF entry that arrived after its interaction was recorded: fill in the scripts. */
function reattribute(s: Session, frames: LoafLike[]): void {
  let changed = false;
  for (const frame of frames) {
    for (let n = interactions.length - 1; n >= 0 && n >= interactions.length - 10; n--) {
      const i = interactions[n]!;
      if (i.attribution === "loaf" && i.scripts.length > 0) continue;
      const end = i.startTime + i.duration;
      if (!(frame.startTime < end && frame.startTime + frame.duration > i.startTime)) continue;
      const result = attributeScripts(i.startTime, end, s.loafs, pageOrigin());
      interactions[n] = { ...i, ...result };
      changed = true;
    }
  }
  if (changed) s.overlay?.refresh();
}

/**
 * Starts measuring interactions: shows the overlay, logs slow interactions to the console and calls
 * `onInteraction`. Returns `stop()`. Calling `start()` again replaces the running session.
 * On the server (no `window`) it does nothing and returns a no-op.
 */
export function start(options: InpSpyOptions = {}): () => void {
  if (!inBrowser()) return noop;
  session?.stop();

  const resolved = resolve(options);
  const support = getSupport();
  eventTimingSupported = support.eventTiming;
  loafSupported = support.longAnimationFrames;
  durationThreshold = resolved.durationThreshold;
  interactions = [];
  longest = [];
  recordedCount = 0;

  const s: Session = {
    options: resolved,
    observers: [],
    overlay: null,
    pending: new Map(),
    recorded: new Map(),
    overlayInputs: [],
    loafs: [],
    inputs: [],
    removeListeners: noop,
    stop: noop,
  };
  session = s;

  if (resolved.overlay) {
    s.overlay = createOverlay({
      position: resolved.position,
      toastDuration: resolved.toastDuration,
      getState: overlayState,
      getReport: () => getReport("markdown"),
      onClear: clear,
    });
    const host = s.overlay.host;
    const remember = (e: Event) => {
      s.overlayInputs.push(e.timeStamp);
      if (s.overlayInputs.length > 20) s.overlayInputs.shift();
    };
    const types = ["pointerdown", "pointerup", "click", "keydown", "keyup"];
    for (const t of types) host.addEventListener(t, remember, true);
    s.removeListeners = () => {
      for (const t of types) host.removeEventListener(t, remember, true);
    };
  }

  // Event Timing reports target: null once the element is removed (a handler re-rendered it away).
  // Describe the target while the event is dispatched, keyed by its timestamp (= the entry's startTime).
  const inputTypes = ["pointerdown", "pointerup", "click", "keydown", "keyup"];
  const seeInput = (e: Event) => {
    if (!(e.target instanceof Element) || s.overlay?.contains(e.target)) return;
    const { selector, text } = describeElement(e.target);
    s.inputs.push({ time: e.timeStamp, name: e.type, selector, text });
    if (s.inputs.length > 30) s.inputs.shift();
  };
  if (eventTimingSupported) {
    for (const t of inputTypes) window.addEventListener(t, seeInput, { capture: true, passive: true });
  }
  const removeOverlayListeners = s.removeListeners;
  s.removeListeners = () => {
    removeOverlayListeners();
    for (const t of inputTypes) window.removeEventListener(t, seeInput, { capture: true });
  };

  if (loafSupported) {
    const loafObserver = new PerformanceObserver((list) => {
      const frames = list.getEntries() as unknown as LoafLike[];
      s.loafs.push(...frames);
      if (s.loafs.length > LOAF_BUFFER) s.loafs.splice(0, s.loafs.length - LOAF_BUFFER);
      reattribute(s, frames);
    });
    try {
      loafObserver.observe({ type: "long-animation-frame", buffered: true });
      s.observers.push(loafObserver);
    } catch {
      loafSupported = false;
    }
  }

  if (eventTimingSupported) {
    const eventObserver = new PerformanceObserver((list) => {
      for (const raw of list.getEntries() as EventTiming[]) {
        if (!raw.interactionId) continue;
        const entry = snapshot(raw);
        const id = entry.interactionId;
        if (s.recorded.has(id)) {
          update(s, id, entry);
          continue;
        }
        const pending = s.pending.get(id);
        if (pending) {
          clearTimeout(pending.timer);
          pending.entries.push(entry);
        }
        const entries = pending?.entries ?? [entry];
        const timer = setTimeout(() => {
          s.pending.delete(id);
          record(s, id, entries);
        }, SETTLE_MS);
        s.pending.set(id, { entries, timer });
      }
    });
    try {
      eventObserver.observe({ type: "event", buffered: true, durationThreshold: resolved.durationThreshold } as PerformanceObserverInit);
      s.observers.push(eventObserver);
    } catch {
      eventTimingSupported = false;
    }
  }
  s.overlay?.refresh();

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    for (const o of s.observers) o.disconnect();
    for (const { timer } of s.pending.values()) clearTimeout(timer);
    s.pending.clear();
    s.removeListeners();
    s.overlay?.destroy();
    s.overlay = null;
    if (session === s) session = null;
  };
  s.stop = stop;
  return stop;
}

/** True while a session started by `start()` is running. */
export function isRunning(): boolean {
  return session !== null;
}
