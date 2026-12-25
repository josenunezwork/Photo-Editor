import { useEffect, useRef, useState } from 'react';

import type { MeasuredSize } from './exportPreviewStatus';
import { fitExportQuality, type ExportSizeFit } from './exportSizeFit';

/** Typing a limit or dragging a size settles first. */
const FIT_SETTLE_MS = 350;

/**
 * Keeps Quality at the highest that fits the largest file size a person set, through every change of size, format or
 * background, until they move Quality themselves. `group` names everything but the quality; `limit` null: nothing to fit.
 */
export function useExportSizeFit({ limit, group, percent, measure, measureWhole, onFit }: {
  limit: number | null;
  group: string;
  percent: number;
  measure: (percent: number, signal: AbortSignal) => Promise<MeasuredSize | null>;
  measureWhole: (percent: number, signal: AbortSignal) => Promise<number | null>;
  onFit: (percent: number) => void;
}) {
  const [byHand, setByHand] = useState<number | null>(null);
  const [done, setDone] = useState<{ key: string; fit: ExportSizeFit | null } | null>(null);
  const [waiting, setWaiting] = useState<{ form: HTMLFormElement; settings: string } | null>(null);
  // The quality to start from: lowered for one size, it goes back up for a smaller one.
  const topRef = useRef(percent);
  const fittedRef = useRef<number | null>(null);
  const settings = JSON.stringify([group, limit]);
  const key = settings + percent.toString();
  // A limit typed anew is a new wish; until then a quality set by hand stays.
  const following = limit !== null && byHand !== limit;
  const busy = following && done?.key !== key;
  const run = { percent, measure, measureWhole, onFit };
  const runRef = useRef(run);
  runRef.current = run;

  useEffect(() => {
    if (!busy || limit === null) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(() => {
      const now = runRef.current.percent;
      if (now !== fittedRef.current) topRef.current = now;
      void fitExportQuality({
        top: topRef.current, maxBytes: limit,
        measure: (value) => signal.aborted ? Promise.resolve(null) : runRef.current.measure(value, signal),
        measureWhole: (value) => signal.aborted ? Promise.resolve(null) : runRef.current.measureWhole(value, signal),
      }).catch(() => null).then((fit) => {
        if (signal.aborted) return;
        // One that cannot fit keeps the quality it had: the size is what has to change.
        const next = fit?.fits ? fit.percent : topRef.current;
        fittedRef.current = next;
        setDone({ key: settings + next.toString(), fit });
        if (next !== now) runRef.current.onFit(next);
      });
    }, FIT_SETTLE_MS);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [busy, key, limit, settings]);

  const fit = done?.key === key ? done.fit : null;
  useEffect(() => {
    if (!waiting || busy) return;
    setWaiting(null);
    if (waiting.settings === settings && following && fit?.fits !== false && waiting.form.isConnected) waiting.form.requestSubmit();
  }, [busy, fit, following, settings, waiting]);

  return {
    busy,
    /** For exactly the settings on screen. */
    fit,
    /** The quality asked for, when a lower one was needed to fit; null otherwise. */
    wanted: following && fit?.fits && percent < topRef.current ? topRef.current : null,
    waiting: waiting !== null && busy,
    /** Export pressed while the quality is still being looked for: it goes once that is known. */
    deferSubmit: (form: HTMLFormElement): boolean => {
      if (busy) setWaiting({ form, settings });
      return busy;
    },
    /** Quality moved by the person: theirs from now on. */
    release: () => {
      setWaiting(null);
      setByHand(limit);
    },
    follow: () => setByHand(null),
  };
}
