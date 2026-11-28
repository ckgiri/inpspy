import { describe, expect, it } from "vitest";
import {
  attributeScripts,
  describeElement,
  elementText,
  estimateInp,
  formatReport,
  groupByInteraction,
  interactionType,
  invokerLabel,
  isThirdParty,
  keepLongest,
  longestEntry,
  rate,
  scriptLabel,
  scriptName,
  summarize,
  type ElementLike,
  type EventEntryLike,
  type ReportContext,
} from "../src/core.js";
import type { InpInteraction, InpScript } from "../src/types.js";

const entry = (e: Partial<EventEntryLike> & { startTime: number; duration: number }): EventEntryLike => ({
  name: "click",
  processingStart: e.startTime,
  processingEnd: e.startTime,
  interactionId: 1,
  ...e,
});

describe("rate", () => {
  it("uses Google's INP thresholds", () => {
    expect(rate(0)).toBe("good");
    expect(rate(200)).toBe("good");
    expect(rate(201)).toBe("needs-improvement");
    expect(rate(500)).toBe("needs-improvement");
    expect(rate(501)).toBe("poor");
  });
});

describe("grouping", () => {
  it("groups by interactionId and ignores entries without one", () => {
    const groups = groupByInteraction([
      entry({ interactionId: 7, startTime: 10, duration: 50 }),
      entry({ interactionId: 0, startTime: 12, duration: 300, name: "mousemove" }),
      entry({ interactionId: 7, startTime: 11, duration: 48 }),
      entry({ interactionId: 14, startTime: 900, duration: 64 }),
    ]);
    expect([...groups.keys()]).toEqual([7, 14]);
    expect(groups.get(7)).toHaveLength(2);
  });

  it("keeps the longest entry per interaction (earliest on ties)", () => {
    const a = entry({ startTime: 10, duration: 120, name: "pointerdown" });
    const b = entry({ startTime: 15, duration: 300, name: "click" });
    const c = entry({ startTime: 5, duration: 300, name: "pointerup" });
    expect(longestEntry([a, b])).toBe(b);
    expect(longestEntry([a, b, c])).toBe(c);
    expect(longestEntry([])).toBeUndefined();
  });
});

describe("summarize (phases)", () => {
  it("splits one entry into input delay, processing and presentation delay", () => {
    const s = summarize([entry({ startTime: 100, duration: 400, processingStart: 130, processingEnd: 430 })])!;
    expect(s.duration).toBe(400);
    expect(s.phases).toEqual({ inputDelay: 30, processing: 300, presentationDelay: 70 });
  });

  it("counts every handler painted in the same frame as processing", () => {
    // A tap: pointerdown, pointerup and click share one frame; the click handler is the slow one.
    const s = summarize([
      entry({ name: "pointerdown", startTime: 1000, duration: 352, processingStart: 1004, processingEnd: 1005 }),
      entry({ name: "pointerup", startTime: 1040, duration: 312, processingStart: 1041, processingEnd: 1042 }),
      entry({ name: "click", startTime: 1040, duration: 312, processingStart: 1042, processingEnd: 1342 }),
    ])!;
    expect(s.main.name).toBe("pointerdown");
    expect(s.duration).toBe(352);
    expect(s.phases).toEqual({ inputDelay: 4, processing: 338, presentationDelay: 10 });
    expect(s.phases.inputDelay + s.phases.processing + s.phases.presentationDelay).toBe(s.duration);
  });

  it("ignores entries of the same interaction painted in another frame", () => {
    const s = summarize([
      entry({ name: "pointerdown", startTime: 1000, duration: 48, processingStart: 1001, processingEnd: 1030 }),
      entry({ name: "click", startTime: 1200, duration: 240, processingStart: 1202, processingEnd: 1400 }),
    ])!;
    expect(s.main.name).toBe("click");
    expect(s.phases).toEqual({ inputDelay: 2, processing: 198, presentationDelay: 40 });
  });

  it("clamps phases to the duration (Event Timing rounds durations to 8 ms)", () => {
    const s = summarize([entry({ startTime: 0, duration: 208, processingStart: 10, processingEnd: 211.4 })])!;
    expect(s.phases.presentationDelay).toBe(0);
    expect(s.phases.processing).toBe(198);
    expect(s.phases.inputDelay + s.phases.processing + s.phases.presentationDelay).toBe(208);
    expect(summarize([])).toBeUndefined();
  });

  it("tells pointer from keyboard interactions", () => {
    expect(interactionType(["pointerdown", "pointerup", "click"])).toBe("pointer");
    expect(interactionType(["keydown", "keyup"])).toBe("keyboard");
  });
});

describe("estimateInp", () => {
  it("is the longest interaction for fewer than 50 interactions", () => {
    expect(estimateInp([], 0)).toBeNull();
    expect(estimateInp([120], 1)).toBe(120);
    expect(estimateInp([80, 340, 120], 12)).toBe(340);
    expect(estimateInp([80, 340, 120], 49)).toBe(340);
  });

  it("skips one interaction per 50 (about the 98th percentile)", () => {
    const longest = [900, 700, 500, 300, 250];
    expect(estimateInp(longest, 50)).toBe(700);
    expect(estimateInp(longest, 120)).toBe(500);
    expect(estimateInp(longest, 199)).toBe(300);
    // Never runs past the recorded values.
    expect(estimateInp([400, 100], 1000)).toBe(100);
  });

  it("keepLongest keeps the 10 largest values", () => {
    const list: number[] = [];
    for (let n = 1; n <= 30; n++) keepLongest(list, n * 10);
    expect(list).toEqual([300, 290, 280, 270, 260, 250, 240, 230, 220, 210]);
  });
});

describe("script attribution (Long Animation Frames)", () => {
  const page = "https://shop.example.com";
  const loafs = [
    {
      startTime: 0,
      duration: 80,
      scripts: [
        { startTime: 5, duration: 70, sourceURL: "https://shop.example.com/app.js", invoker: "TimerHandler:setTimeout", invokerType: "user-callback" },
      ],
    },
    {
      startTime: 990,
      duration: 420,
      scripts: [
        { startTime: 991, duration: 20, sourceURL: "https://shop.example.com/app.js", invoker: "BUTTON#buy.onpointerdown", invokerType: "event-listener" },
        {
          startTime: 1012,
          duration: 310,
          sourceURL: "https://www.googletagmanager.com/gtm.js?id=GTM-1",
          sourceFunctionName: "track",
          invoker: "BUTTON#buy.onclick",
          invokerType: "event-listener",
          forcedStyleAndLayoutDuration: 12.5,
        },
        { startTime: 1395, duration: 10, sourceURL: "", invoker: "FrameRequestCallback", invokerType: "user-callback" },
      ],
    },
    { startTime: 5000, duration: 60, scripts: [{ startTime: 5001, duration: 55, sourceURL: "https://shop.example.com/late.js" }] },
  ];

  it("lists the scripts of overlapping frames that ran during the interaction, longest first", () => {
    const { attribution, scripts } = attributeScripts(1000, 1352, loafs, page);
    expect(attribution).toBe("loaf");
    expect(scripts.map((s) => [scriptName(s.url), s.duration])).toEqual([
      ["gtm.js", 310],
      ["app.js", 20],
    ]);
    expect(scripts[0]).toMatchObject({ thirdParty: true, functionName: "track", forcedStyleAndLayoutDuration: 12.5 });
    expect(scripts[1]!.thirdParty).toBe(false);
  });

  it("reports `none` when no long animation frame overlaps", () => {
    expect(attributeScripts(2000, 2100, loafs, page)).toEqual({ attribution: "none", scripts: [] });
  });

  it("keeps a script that was already running when the input arrived (input delay)", () => {
    const { scripts } = attributeScripts(30, 120, loafs, page);
    expect(scripts.map((s) => s.invoker)).toEqual(["TimerHandler:setTimeout"]);
  });

  it("detects third-party scripts by origin", () => {
    expect(isThirdParty("https://cdn.other.com/x.js", page)).toBe(true);
    expect(isThirdParty("https://shop.example.com/x.js", page)).toBe(false);
    expect(isThirdParty("/x.js", page)).toBe(false);
    expect(isThirdParty("http://shop.example.com/x.js", page)).toBe(true);
    expect(isThirdParty("https://shop.example.com:8443/x.js", page)).toBe(true);
    expect(isThirdParty("", page)).toBe(false);
    expect(isThirdParty("chrome-extension://abc/content.js", page)).toBe(true);
  });

  it("labels scripts like the toast does", () => {
    const script: InpScript = {
      url: "https://www.googletagmanager.com/gtm.js?id=GTM-1",
      functionName: "",
      invoker: "BUTTON#buy.onclick",
      invokerType: "event-listener",
      duration: 410.3,
      forcedStyleAndLayoutDuration: 0,
      startTime: 0,
      thirdParty: true,
    };
    expect(scriptLabel(script)).toBe("410 ms · gtm.js (third-party) · click handler");
    expect(scriptLabel({ ...script, functionName: "track", thirdParty: false })).toBe("410 ms · gtm.js · track() · click handler");
    expect(invokerLabel({ invoker: "TimerHandler:setTimeout", invokerType: "user-callback" })).toBe("setTimeout callback");
    expect(invokerLabel({ invoker: "FrameRequestCallback", invokerType: "user-callback" })).toBe("requestAnimationFrame callback");
    expect(invokerLabel({ invoker: "Response.json.then", invokerType: "resolve-promise" })).toBe("Response.json.then (then)");
    expect(invokerLabel({ invoker: "https://x/app.js", invokerType: "classic-script" })).toBe("script evaluation");
    expect(scriptName("")).toBe("(inline or unknown script)");
    expect(scriptName("https://cdn.example.com/")).toBe("cdn.example.com");
  });
});

describe("describeElement", () => {
  const node = (tagName: string, attrs: Record<string, string> = {}, text = "", parent: ElementLike | null = null): ElementLike => ({
    tagName,
    getAttribute: (name) => attrs[name] ?? null,
    textContent: text,
    parentElement: parent,
  });

  it("uses tag#id when the element has an id", () => {
    expect(describeElement(node("BUTTON", { id: "buy", class: "btn" }, "  Add\n to   cart "))).toEqual({
      selector: "button#buy",
      text: "Add to cart",
    });
  });

  it("uses classes and data-testid, or the closest ancestor with an id", () => {
    const card = node("SECTION", { id: "product" });
    const wrap = node("DIV", { class: "actions" }, "", card);
    expect(describeElement(node("BUTTON", { class: "btn primary large", "data-testid": "add" }, "Add", wrap)).selector).toBe(
      'button.btn.primary[data-testid="add"]',
    );
    expect(describeElement(node("BUTTON", { class: "btn  primary" }, "Add", wrap)).selector).toBe("section#product button.btn.primary");
    expect(describeElement(node("A", {}, "Home")).selector).toBe("a");
  });

  it("skips very long (generated) class names and escapes odd characters", () => {
    expect(describeElement(node("DIV", { class: `${"x".repeat(40)} ok md:p-4` })).selector).toBe("div.ok.md\\:p-4");
  });

  it("prefers labels, never reads an input's value, and truncates", () => {
    expect(elementText(node("BUTTON", { "aria-label": "Close dialog" }, "×"))).toBe("Close dialog");
    expect(elementText(node("INPUT", { placeholder: "Search", value: "secret" }))).toBe("Search");
    expect(elementText(node("INPUT", { name: "password" }))).toBe("password");
    expect(elementText(node("P", {}, "a".repeat(100)))).toBe(`${"a".repeat(31)}…`);
  });

  it("handles a removed target (null)", () => {
    expect(describeElement(null)).toEqual({ selector: "(removed element)", text: "" });
  });
});

describe("formatReport", () => {
  const interaction: InpInteraction = {
    id: 21,
    type: "pointer",
    events: ["pointerdown", "pointerup", "click"],
    startTime: 1000,
    duration: 352,
    rating: "needs-improvement",
    phases: { inputDelay: 4, processing: 338, presentationDelay: 10 },
    target: "button#buy",
    targetText: "Add | cart",
    scripts: [
      {
        url: "https://www.googletagmanager.com/gtm.js",
        functionName: "track",
        invoker: "BUTTON#buy.onclick",
        invokerType: "event-listener",
        duration: 310,
        forcedStyleAndLayoutDuration: 12,
        startTime: 1012,
        thirdParty: true,
      },
    ],
    attribution: "loaf",
    url: "https://shop.example.com/p/1",
  };
  const context: ReportContext = {
    url: "https://shop.example.com/p/1",
    inp: 352,
    interactionCount: 6,
    durationThreshold: 40,
    loafSupported: true,
  };

  it("renders Markdown with a table and the slowest interactions with their scripts", () => {
    const md = formatReport([interaction, { ...interaction, id: 28, duration: 64, rating: "good", scripts: [], attribution: "none" }], context);
    expect(md).toContain("- Page INP (estimate): **352 ms** (needs improvement), 6 interactions");
    expect(md).toContain('| 1 | 352 ms | needs improvement | click | `button#buy` "Add \\| cart" | 4 ms | 338 ms | 10 ms |');
    expect(md).toContain('#### 352 ms · click on `button#buy` "Add | cart"');
    expect(md).toContain("  - 310 ms · `https://www.googletagmanager.com/gtm.js` (third-party) · `track()` · click handler · 12 ms forced layout");
    expect(md).toContain("- Scripts: no long animation frame overlapped this interaction");
    // The slowest section is sorted by duration.
    expect(md.indexOf("#### 352 ms")).toBeLessThan(md.indexOf("#### 64 ms"));
  });

  it("notes missing attribution and empty reports", () => {
    const md = formatReport([], { ...context, inp: null, loafSupported: false });
    expect(md).toContain("no interaction at or above 40 ms yet");
    expect(md).toContain("needs the Long Animation Frames API");
    expect(md).not.toContain("| # |");
  });

  it("renders JSON", () => {
    const json = JSON.parse(formatReport([interaction], context, "json"));
    expect(json).toMatchObject({ inp: 352, rating: "needs-improvement", interactionCount: 6, loafSupported: true });
    expect(json.interactions[0].scripts[0].url).toContain("gtm.js");
  });
});
