import { useEffect, useRef } from "react";
import { start, type InpInteraction, type InpSpyOptions } from "inpspy";

/* React bindings. Imports the main entry by package name so both entries share one session. */

/**
 * Starts inpspy when the component mounts and stops it on unmount. Strict Mode safe: the double
 * mount/unmount of development leaves exactly one running session. Restarts when an option changes
 * (`onInteraction` may change freely).
 */
export function useInpSpy(options: InpSpyOptions = {}): void {
  const callback = useRef(options.onInteraction);
  callback.current = options.onInteraction;
  const { threshold, durationThreshold, overlay, console: log, maxEntries, position, toastDuration } = options;

  useEffect(
    () =>
      start({
        threshold,
        durationThreshold,
        overlay,
        console: log,
        maxEntries,
        position,
        toastDuration,
        onInteraction: (interaction: InpInteraction) => callback.current?.(interaction),
      }),
    [threshold, durationThreshold, overlay, log, maxEntries, position, toastDuration],
  );
}

export type InpSpyProps = InpSpyOptions;

/** Renders nothing; runs inpspy while mounted. `<InpSpy threshold={150} position="bottom-left" />` */
export function InpSpy(props: InpSpyProps): null {
  useInpSpy(props);
  return null;
}

export type { InpInteraction, InpSpyOptions } from "inpspy";
