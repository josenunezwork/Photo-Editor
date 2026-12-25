import { useEffect, useRef, useState } from 'react';

import type { EncodeOptions } from '@/lib/export/exportFormats';
import type { MeasuredSize } from './exportPreviewStatus';

/** What one card or preset would write. No options: its size cannot be told before it is chosen. */
export interface ExportSizeChoice { readonly id: string; readonly options: EncodeOptions | null }
/** `stale`: measured for the settings before the last change; the new figure is on its way. */
export interface ExportChoiceSize { readonly size: MeasuredSize; readonly stale: boolean }

/** The preview and its size come first; the other choices are measured once nothing has changed for this long. */
const CHOICE_SETTLE_MS = 500;

/**
 * The file size of every choice on screen, so each shows its cost before it is taken. `source` names the photo and the
 * area; equal options, equal files. One encode at a time, each of them dropped when a setting changes.
 */
export function useExportChoiceSizes({ source, choices, current, idle, measure }: {
  source: string;
  choices: readonly ExportSizeChoice[];
  /** The file the preview has measured. */
  current: { readonly options: EncodeOptions; readonly size: MeasuredSize } | null;
  /** The preview is settled and nothing else needs the encoder. */
  idle: boolean;
  measure: (options: EncodeOptions, signal: AbortSignal) => Promise<MeasuredSize | null>;
}): (id: string) => ExportChoiceSize | null {
  const known = useRef({ source, byFile: new Map<string, MeasuredSize | null>(), last: new Map<string, MeasuredSize>() });
  const [, setMeasured] = useState(0);
  if (known.current.source !== source) known.current = { source, byFile: new Map(), last: new Map() };
  const { byFile, last } = known.current;
  if (current) byFile.set(JSON.stringify(current.options), current.size);
  const keys = new Map(choices.flatMap(({ id, options }) => options ? [[id, JSON.stringify(options)] as const] : []));
  for (const [id, key] of keys) {
    const size = byFile.get(key);
    if (size) last.set(id, size);
  }
  const measureRef = useRef(measure);
  measureRef.current = measure;
  const wanted = JSON.stringify([...new Set(keys.values())].filter((key) => !byFile.has(key)));
  useEffect(() => {
    if (!idle || wanted === '[]') return;
    const controller = new AbortController();
    const files = known.current.byFile;
    const timer = window.setTimeout(() => {
      void (async () => {
        for (const key of JSON.parse(wanted) as string[]) {
          if (controller.signal.aborted) return;
          const size = await measureRef.current(JSON.parse(key) as EncodeOptions, controller.signal).catch(() => null);
          if (controller.signal.aborted) return;
          // One that cannot be measured keeps an empty figure and is not tried again for this photo.
          files.set(key, size);
          setMeasured((count) => count + 1);
        }
      })();
    }, CHOICE_SETTLE_MS);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [idle, source, wanted]);
  return (id) => {
    const key = keys.get(id);
    if (key === undefined) return null;
    const size = byFile.get(key);
    if (size) return { size, stale: false };
    const before = last.get(id);
    return before ? { size: before, stale: true } : null;
  };
}
