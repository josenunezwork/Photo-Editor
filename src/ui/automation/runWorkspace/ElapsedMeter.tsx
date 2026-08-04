import { useEffect, useState } from "react";

/** m:ss rendering for the live budget meter; input is already clamped ms. */
export function formatTelemetryElapsed(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * The budget meter's elapsed display, owning its own 1 Hz interval. Rendered
 * only while a run is live (the meter unmounts at terminal stages), so the
 * tick re-renders this one span instead of the whole workspace.
 */
export function ElapsedMeter({
  readElapsedMs,
}: {
  readonly readElapsedMs: () => number;
}) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const interval = window.setInterval(
      () => setTick((tick) => (tick + 1) % 1_000_000),
      1000,
    );
    return () => window.clearInterval(interval);
  }, []);
  return <span>Elapsed {formatTelemetryElapsed(readElapsedMs())}</span>;
}
