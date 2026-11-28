import type { Attribution, InpInteraction, InpScript, Phases, Rating, ReportFormat } from "./types.js";

/* Pure measurement and formatting helpers. No DOM or window access here, so all of it is unit-tested in Node. */

export const GOOD = 200;
export const POOR = 500;

/** The subset of a `PerformanceEventTiming` entry inpspy reads. */
export interface EventEntryLike {
  name: string;
  startTime: number;
  duration: number;
  processingStart: number;
  processingEnd: number;
  interactionId: number;
}

/** The subset of a `PerformanceScriptTiming` (Long Animation Frames) inpspy reads. */
export interface ScriptTimingLike {
  startTime: number;
  duration: number;
  sourceURL?: string;
  sourceFunctionName?: string;
  invoker?: string;
  invokerType?: string;
  forcedStyleAndLayoutDuration?: number;
}

/** The subset of a `PerformanceLongAnimationFrameTiming` entry inpspy reads. */
export interface LoafLike {
  startTime: number;
  duration: number;
  scripts?: readonly ScriptTimingLike[];
}

/** Google's thresholds: good ≤ 200 ms, needs improvement ≤ 500 ms, poor above. */
export function rate(duration: number): Rating {
  if (duration <= GOOD) return "good";
  if (duration <= POOR) return "needs-improvement";
  return "poor";
}

export const RATING_LABEL: Record<Rating, string> = {
  good: "good",
  "needs-improvement": "needs improvement",
  poor: "poor",
};

/** Groups entries by `interactionId`, ignoring entries that are not part of an interaction (`interactionId` 0). */
export function groupByInteraction<T extends EventEntryLike>(entries: readonly T[]): Map<number, T[]> {
  const groups = new Map<number, T[]>();
  for (const entry of entries) {
    if (!entry.interactionId) continue;
    const list = groups.get(entry.interactionId);
    if (list) list.push(entry);
    else groups.set(entry.interactionId, [entry]);
  }
  return groups;
}

/** The longest entry (ties: the earliest one). This entry's duration is the interaction's duration. */
export function longestEntry<T extends EventEntryLike>(entries: readonly T[]): T | undefined {
  let best: T | undefined;
  for (const entry of entries) {
    if (!best || entry.duration > best.duration || (entry.duration === best.duration && entry.startTime < best.startTime)) {
      best = entry;
    }
  }
  return best;
}

export interface Summary<T extends EventEntryLike> {
  /** The longest entry. */
  main: T;
  startTime: number;
  duration: number;
  phases: Phases;
  /** Entries that were presented in the same frame as the longest one (their handlers count as processing). */
  frame: T[];
}

/**
 * Splits one interaction into input delay, processing and presentation delay.
 *
 * The interaction's duration is the longest entry's. Processing runs from the first handler to the last
 * handler among the entries painted in the same frame (pointerdown, pointerup and click of one tap usually
 * share a frame), so a slow click handler counts as processing, not as presentation of the pointerdown.
 * The phases always add up to `duration`. Event Timing rounds durations to 8 ms, which is why entries
 * within 8 ms of the same end time count as one frame.
 */
export function summarize<T extends EventEntryLike>(entries: readonly T[]): Summary<T> | undefined {
  const main = longestEntry(entries);
  if (!main) return undefined;
  const end = main.startTime + main.duration;
  const frame = entries.filter((e) => Math.abs(e.startTime + e.duration - end) <= 8 && e.startTime >= main.startTime - 8);
  let first = Infinity;
  let last = -Infinity;
  for (const e of frame) {
    first = Math.min(first, e.processingStart);
    last = Math.max(last, e.processingEnd);
  }
  const processingStart = clamp(first, main.startTime, end);
  const processingEnd = clamp(last, processingStart, end);
  return {
    main,
    startTime: main.startTime,
    duration: main.duration,
    phases: {
      inputDelay: processingStart - main.startTime,
      processing: processingEnd - processingStart,
      presentationDelay: end - processingEnd,
    },
    frame,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function interactionType(events: readonly string[]): "pointer" | "keyboard" {
  return events.some((name) => name.startsWith("key")) ? "keyboard" : "pointer";
}

/**
 * The page INP estimate, as web-vitals computes it: the longest interaction, or with 50 or more
 * interactions roughly the 98th percentile (one interaction is skipped for every 50).
 *
 * @param longest durations of the longest recorded interactions (any order; the 10 longest are enough)
 * @param interactionCount how many interactions the page had in total
 * @returns the estimate in ms, or `null` when nothing was recorded
 */
export function estimateInp(longest: readonly number[], interactionCount: number): number | null {
  if (longest.length === 0) return null;
  const sorted = [...longest].sort((a, b) => b - a);
  const skip = Math.floor(Math.max(interactionCount, longest.length) / 50);
  return sorted[Math.min(skip, sorted.length - 1)]!;
}

/** Keeps the `max` largest values (descending). Mutates and returns `list`. */
export function keepLongest(list: number[], value: number, max = 10): number[] {
  list.push(value);
  list.sort((a, b) => b - a);
  if (list.length > max) list.length = max;
  return list;
}

/** True when `url` is on a different origin than the page. Empty URLs are not third-party. */
export function isThirdParty(url: string, pageOrigin: string): boolean {
  if (!url || !pageOrigin || pageOrigin === "null") return false;
  try {
    const u = new URL(url, pageOrigin);
    // Non-special schemes (chrome-extension:, moz-extension:) have an opaque origin in some engines.
    const origin = u.origin !== "null" ? u.origin : u.host ? `${u.protocol}//${u.host}` : "";
    return origin !== "" && origin !== pageOrigin;
  } catch {
    return false;
  }
}

/**
 * Finds the Long Animation Frames that overlap an interaction ([start, end]) and lists the scripts that
 * ran during it, longest first. Scripts from an overlapping frame that ran entirely before or after the
 * interaction are left out.
 */
export function attributeScripts(
  start: number,
  end: number,
  loafs: readonly LoafLike[],
  pageOrigin: string,
): { attribution: Exclude<Attribution, "unsupported">; scripts: InpScript[] } {
  const frames = loafs.filter((f) => f.startTime < end && f.startTime + f.duration > start);
  if (frames.length === 0) return { attribution: "none", scripts: [] };
  const scripts: InpScript[] = [];
  for (const frame of frames) {
    for (const s of frame.scripts ?? []) {
      if (!(s.startTime < end && s.startTime + s.duration > start)) continue;
      const url = s.sourceURL ?? "";
      scripts.push({
        url,
        functionName: s.sourceFunctionName ?? "",
        invoker: s.invoker ?? "",
        invokerType: s.invokerType ?? "",
        duration: s.duration,
        forcedStyleAndLayoutDuration: s.forcedStyleAndLayoutDuration ?? 0,
        startTime: s.startTime,
        thirdParty: isThirdParty(url, pageOrigin),
      });
    }
  }
  scripts.sort((a, b) => b.duration - a.duration);
  return { attribution: "loaf", scripts };
}

/** The file name of a script URL (`https://cdn.example.com/js/gtm.js?id=1` → `gtm.js`), or its host. */
export function scriptName(url: string): string {
  if (!url) return "(inline or unknown script)";
  try {
    const u = new URL(url);
    const file = u.pathname.split("/").filter(Boolean).pop();
    return file ? decodeURIComponent(file) : u.host || url;
  } catch {
    return url.split(/[?#]/)[0]!.split("/").filter(Boolean).pop() ?? url;
  }
}

/** A short description of what called a script: `click handler`, `setTimeout callback`, … */
export function invokerLabel(script: Pick<InpScript, "invoker" | "invokerType">): string {
  const { invoker, invokerType } = script;
  if (invokerType === "event-listener") {
    const event = invoker.slice(invoker.lastIndexOf(".") + 1).replace(/^on/, "");
    return event ? `${event} handler` : "event listener";
  }
  if (invokerType === "user-callback") {
    if (invoker.startsWith("TimerHandler:")) return `${invoker.slice(13)} callback`;
    if (invoker === "FrameRequestCallback") return "requestAnimationFrame callback";
    if (invoker === "IdleRequestCallback") return "requestIdleCallback callback";
    return invoker ? `${invoker} callback` : "callback";
  }
  if (invokerType === "resolve-promise" || invokerType === "reject-promise") {
    return invoker ? `${invoker} (${invokerType === "resolve-promise" ? "then" : "catch"})` : "promise callback";
  }
  if (invokerType === "classic-script" || invokerType === "module-script") return "script evaluation";
  return invoker || invokerType || "script";
}

/** `410 ms · gtm.js (third-party) · click handler` */
export function scriptLabel(script: InpScript): string {
  const parts = [`${ms(script.duration)}`, `${scriptName(script.url)}${script.thirdParty ? " (third-party)" : ""}`];
  parts.push(script.functionName ? `${script.functionName}() · ${invokerLabel(script)}` : invokerLabel(script));
  return parts.join(" · ");
}

export function ms(value: number): string {
  return `${Math.round(value)} ms`;
}

/* ---------- Target element ---------- */

/** The subset of an `Element` the selector builder reads. */
export interface ElementLike {
  tagName: string;
  id?: string;
  getAttribute?(name: string): string | null;
  textContent?: string | null;
  parentElement?: ElementLike | null;
}

const MAX_TEXT = 32;

function escapeIdent(value: string): string {
  const css = (globalThis as { CSS?: { escape?: (v: string) => string } }).CSS;
  if (css?.escape) return css.escape(value);
  return value.replace(/^(\d)/, "\\3$1 ").replace(/[^\w-]/g, "\\$&");
}

function attr(el: ElementLike, name: string): string {
  return (el.getAttribute?.(name) ?? "").trim();
}

/** `button#buy`, `button.btn.primary[data-testid="add"]` */
export function selectorPart(el: ElementLike): string {
  const tag = el.tagName.toLowerCase();
  const id = el.id ?? attr(el, "id");
  if (id) return `${tag}#${escapeIdent(id)}`;
  let part = tag;
  const classes = attr(el, "class")
    .split(/\s+/)
    .filter((c) => c && c.length <= 30)
    .slice(0, 2);
  for (const c of classes) part += `.${escapeIdent(c)}`;
  const testId = attr(el, "data-testid");
  if (testId) part += `[data-testid="${testId.replace(/["\\]/g, "\\$&")}"]`;
  return part;
}

/** A short, readable label for an element: aria-label, title, alt, placeholder or its text. Never an input's value. */
export function elementText(el: ElementLike): string {
  const tag = el.tagName.toLowerCase();
  let text =
    attr(el, "aria-label") || attr(el, "title") || attr(el, "alt") || attr(el, "placeholder");
  if (!text && tag !== "input" && tag !== "textarea" && tag !== "select") text = el.textContent ?? "";
  if (!text && (tag === "input" || tag === "select" || tag === "textarea")) text = attr(el, "name");
  text = text.replace(/\s+/g, " ").trim();
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text;
}

/**
 * A readable selector for an interaction target: `tag#id`, or `tag.class[data-testid]` prefixed with the
 * closest ancestor that has an id (`#product button.add`). `(removed element)` for a null target.
 */
export function describeElement(el: ElementLike | null | undefined): { selector: string; text: string } {
  if (!el || typeof el.tagName !== "string") return { selector: "(removed element)", text: "" };
  let selector = selectorPart(el);
  if (!selector.includes("#") && !selector.includes("[data-testid")) {
    let parent = el.parentElement ?? null;
    for (let depth = 0; parent && depth < 6; depth++, parent = parent.parentElement ?? null) {
      const pid = parent.id ?? attr(parent, "id");
      if (pid) {
        selector = `${parent.tagName.toLowerCase()}#${escapeIdent(pid)} ${selector}`;
        break;
      }
    }
  }
  return { selector, text: elementText(el) };
}

/* ---------- Reports ---------- */

export interface ReportContext {
  url: string;
  /** Page INP estimate in ms, or null when nothing was recorded. */
  inp: number | null;
  /** Interactions on the page so far. */
  interactionCount: number;
  durationThreshold: number;
  loafSupported: boolean;
}

function cell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

function code(value: string): string {
  return `\`${value.replace(/`/g, "'")}\``;
}

function target(i: InpInteraction): string {
  return i.targetText ? `${code(i.target)} "${i.targetText}"` : code(i.target);
}

function eventName(i: InpInteraction): string {
  const named = ["click", "keydown", "keyup", "pointerup", "pointerdown", "keypress"];
  return named.find((n) => i.events.includes(n)) ?? i.events[0] ?? i.type;
}

/** Renders recorded interactions as Markdown (for an issue or PR) or JSON. */
export function formatReport(
  interactions: readonly InpInteraction[],
  context: ReportContext,
  format: ReportFormat = "markdown",
): string {
  if (format === "json") {
    return JSON.stringify(
      {
        url: context.url,
        inp: context.inp,
        rating: context.inp === null ? null : rate(context.inp),
        interactionCount: context.interactionCount,
        durationThreshold: context.durationThreshold,
        loafSupported: context.loafSupported,
        interactions,
      },
      null,
      2,
    );
  }
  const lines: string[] = ["## inpspy report", ""];
  lines.push(`- Page: ${context.url}`);
  lines.push(
    context.inp === null
      ? `- Page INP (estimate): no interaction at or above ${context.durationThreshold} ms yet`
      : `- Page INP (estimate): **${ms(context.inp)}** (${RATING_LABEL[rate(context.inp)]}), ${context.interactionCount} interaction${context.interactionCount === 1 ? "" : "s"}`,
  );
  lines.push(
    `- Recorded: ${interactions.length} interaction${interactions.length === 1 ? "" : "s"} at or above ${context.durationThreshold} ms`,
  );
  if (!context.loafSupported) {
    lines.push("- Script attribution: not available (needs the Long Animation Frames API, Chromium 123+)");
  }
  if (interactions.length === 0) return `${lines.join("\n")}\n`;

  lines.push("", "| # | Duration | Rating | Event | Target | Input delay | Processing | Presentation |");
  lines.push("| ---: | ---: | --- | --- | --- | ---: | ---: | ---: |");
  interactions.forEach((i, n) => {
    lines.push(
      `| ${n + 1} | ${ms(i.duration)} | ${RATING_LABEL[i.rating]} | ${eventName(i)} | ${cell(target(i))} | ${ms(i.phases.inputDelay)} | ${ms(i.phases.processing)} | ${ms(i.phases.presentationDelay)} |`,
    );
  });

  const slowest = [...interactions].sort((a, b) => b.duration - a.duration).slice(0, 5);
  lines.push("", "### Slowest interactions");
  for (const i of slowest) {
    lines.push("", `#### ${ms(i.duration)} · ${eventName(i)} on ${target(i)}`);
    lines.push(
      `- Input delay ${ms(i.phases.inputDelay)} · processing ${ms(i.phases.processing)} · presentation delay ${ms(i.phases.presentationDelay)}`,
    );
    if (i.attribution === "unsupported") continue;
    if (i.scripts.length === 0) {
      lines.push(
        i.attribution === "none"
          ? "- Scripts: no long animation frame overlapped this interaction"
          : "- Scripts: none over 5 ms (the time went into rendering or browser work)",
      );
      continue;
    }
    lines.push("- Scripts:");
    for (const s of i.scripts.slice(0, 5)) {
      const fn = s.functionName ? ` · ${code(`${s.functionName}()`)}` : "";
      const forced = s.forcedStyleAndLayoutDuration >= 1 ? ` · ${ms(s.forcedStyleAndLayoutDuration)} forced layout` : "";
      lines.push(
        `  - ${ms(s.duration)} · ${s.url ? code(s.url) : "inline or unknown script"}${s.thirdParty ? " (third-party)" : ""}${fn} · ${invokerLabel(s)}${forced}`,
      );
    }
  }
  return `${lines.join("\n")}\n`;
}
