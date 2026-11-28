/** Google's INP rating: good ≤ 200 ms, needs improvement ≤ 500 ms, poor above. */
export type Rating = "good" | "needs-improvement" | "poor";

export type Position = "bottom-right" | "bottom-left" | "top-right" | "top-left";

/** Where the time of one interaction went. The three phases add up to `duration`. */
export interface Phases {
  /** From the input (click, tap, key press) until its first event handler started. Long when the main thread was busy with other work. */
  inputDelay: number;
  /** Time spent running the event handlers (pointerdown, pointerup, click, keydown, …) for this interaction. */
  processing: number;
  /** From the end of the handlers until the next frame was painted: style, layout, paint. */
  presentationDelay: number;
}

/** A script that ran during the interaction, from the Long Animation Frames API. */
export interface InpScript {
  /** Script URL (`sourceURL`), or `""` when the browser doesn't report one. */
  url: string;
  /** Function name (`sourceFunctionName`), or `""`. */
  functionName: string;
  /** What called the script, e.g. `BUTTON#buy.onclick`, `TimerHandler:setTimeout`. */
  invoker: string;
  /** `event-listener`, `user-callback`, `classic-script`, `module-script`, `resolve-promise`, `reject-promise`. */
  invokerType: string;
  /** Time the script ran, in ms. */
  duration: number;
  /** Time spent in forced (synchronous) style and layout inside the script, in ms. */
  forcedStyleAndLayoutDuration: number;
  /** Script start, in ms since navigation start (same clock as `InpInteraction.startTime`). */
  startTime: number;
  /** The script comes from a different origin than the page. */
  thirdParty: boolean;
}

/**
 * How scripts were attributed:
 * - `loaf`: Long Animation Frames entries were found for the interaction (`scripts` may still be empty
 *   when no single script ran 5 ms or more, e.g. the time went into rendering);
 * - `none`: the API is supported but no long animation frame (50 ms or more) overlapped the interaction;
 * - `unsupported`: the browser has no Long Animation Frames API (needs Chromium 123+).
 */
export type Attribution = "loaf" | "none" | "unsupported";

/** One user interaction (a click, tap or key press), measured with the Event Timing API. */
export interface InpInteraction {
  /** The browser's `interactionId`. */
  id: number;
  /** `pointer` for clicks and taps, `keyboard` for key presses. */
  type: "pointer" | "keyboard";
  /** The event types seen for this interaction, e.g. `["pointerdown", "pointerup", "click"]`. */
  events: string[];
  /** Input time, in ms since navigation start (`performance.now()` clock). */
  startTime: number;
  /** Time from the input until the next paint, in ms. This is the number INP is made of. */
  duration: number;
  rating: Rating;
  phases: Phases;
  /** A readable CSS selector for the target element, e.g. `button#buy.btn`, or `(removed element)`. */
  target: string;
  /** A short text hint for the target (its label or text), or `""`. */
  targetText: string;
  /** Scripts that ran during the interaction, longest first. */
  scripts: InpScript[];
  attribution: Attribution;
  /** Page URL when the interaction happened. */
  url: string;
}

export interface InpSpyOptions {
  /** Interactions at or above this duration (ms) show a toast and a console report. Default `200`. */
  threshold?: number;
  /** Event Timing `durationThreshold` (ms): shorter interactions are not recorded at all. Default `40`, minimum `16`. */
  durationThreshold?: number;
  /** Show the on-page overlay. Default `true`. */
  overlay?: boolean;
  /** Log a grouped console report for each slow interaction. Default `true`. */
  console?: boolean;
  /** How many interactions the panel and `getInteractions()` keep. Default `50`. */
  maxEntries?: number;
  /** Overlay corner. Default `"bottom-right"`. */
  position?: Position;
  /** How long a toast stays, in ms. `0` keeps toasts until closed. Default `8000`. */
  toastDuration?: number;
  /** Called for every recorded interaction (at or above `durationThreshold`), slow or not. */
  onInteraction?: (interaction: InpInteraction) => void;
}

export type ReportFormat = "markdown" | "json";
