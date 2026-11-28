// @vitest-environment node
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { clear, getInteractions, getReport, getSupport, isRunning, start } from "../src/index.js";
import { InpSpy, useInpSpy } from "../src/react.js";

function App() {
  useInpSpy({ threshold: 100 });
  return (
    <main>
      <InpSpy position="top-left" />
      hello
    </main>
  );
}

describe("on the server (no window)", () => {
  it("imports, and start() is a no-op returning a no-op stop()", () => {
    expect(typeof window).toBe("undefined");
    expect(typeof document).toBe("undefined");
    const stop = start({ onInteraction: () => {} });
    expect(typeof stop).toBe("function");
    expect(() => stop()).not.toThrow();
    expect(isRunning()).toBe(false);
    expect(getInteractions()).toEqual([]);
    expect(getSupport()).toEqual({ eventTiming: false, longAnimationFrames: false });
    expect(() => clear()).not.toThrow();
    expect(getReport()).toContain("no interaction at or above 40 ms yet");
    expect(JSON.parse(getReport("json")).interactions).toEqual([]);
  });

  it("renders <InpSpy /> and useInpSpy to nothing", () => {
    expect(renderToString(<App />)).toBe("<main>hello</main>");
  });
});
