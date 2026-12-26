import { useEffect, useRef, useState } from 'react';

import type { EncodeOptions, PixelBuffer } from '@/lib/export/exportFormats';
import type { ExportPreviewSample } from '@/lib/export/previewEstimate';
import type { MeasuredSize } from './exportPreviewStatus';

/** The pixels the preview was encoded from, with the options that turn them into the file. */
export interface ExportEncodeInput { readonly input: PixelBuffer | ExportPreviewSample; readonly options: EncodeOptions }
/** Null until the preview has read its pixels, or once the photo changed. */
type ReadInput = () => Promise<ExportEncodeInput | null>;

/**
 * The size that follows a Quality drag: encodes run one after another, each taking the newest setting. The settled
 * preview still measures the setting the person stops on. `group` names the other settings a number is good for.
 */
export function useExportLiveSize({ enabled, quality, group, read, isCurrent }: {
  enabled: boolean; quality: number; group: string; read: ReadInput; isCurrent: () => boolean;
}): MeasuredSize | null {
  const [live, setLive] = useState<{ group: string; size: MeasuredSize } | null>(null);
  const jobRef = useRef<{ running: boolean; next: (() => Promise<void>) | null }>({ running: false, next: null });
  const qualityRef = useRef(quality);
  useEffect(() => {
    const moved = qualityRef.current !== quality;
    qualityRef.current = quality;
    if (!enabled || !moved || typeof Worker === 'undefined') return;
    const job = jobRef.current;
    job.next = async () => {
      const ready = await read();
      if (!ready) return;
      const { encodePreviewInWorker } = await import('@/lib/export/encoderWorker');
      const result = await encodePreviewInWorker(ready.input, ready.options, new AbortController().signal);
      if (isCurrent()) setLive({ group, size: { bytes: result.estimate ?? result.blob.size, estimated: result.estimate !== undefined } });
    };
    if (job.running) return;
    job.running = true;
    void (async () => {
      while (job.next) {
        const run = job.next;
        job.next = null;
        // The settled preview reports a failure; here the last size stays.
        await run().catch(() => undefined);
      }
      job.running = false;
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Only a moved Quality starts a measure; everything else it reads is this render's.
  }, [quality]);
  // A size from an earlier visit to these settings may be another quality's.
  useEffect(() => () => setLive(null), [group]);
  return live?.group === group ? live.size : null;
}

/** What Hold for Original and the compare divider show: the same pixels at the same size, written without loss. Made on first need, kept per `key`. */
export function useExportOriginal({ available, key, read, isCurrent }: {
  available: boolean; key: string; read: ReadInput; isCurrent: () => boolean;
}) {
  const [original, setOriginal] = useState<{ key: string; url: string } | null>(null);
  const [held, setHeld] = useState(false);
  const requestRef = useRef<string | null>(null);
  const keyRef = useRef(key);
  keyRef.current = key;
  useEffect(() => () => { if (original) URL.revokeObjectURL(original.url); }, [original]);
  const prepare = () => {
    if (!available || requestRef.current === key) return;
    requestRef.current = key;
    void (async () => {
      const ready = await read();
      if (!ready) throw new Error('The preview pixels are not ready.');
      const { encodePreviewInWorker } = await import('@/lib/export/encoderWorker');
      const source = 'data' in ready.input ? ready.input : ready.input.visible;
      if (!source) throw new Error('The preview pixels are not ready.');
      const { blob } = await encodePreviewInWorker(source,
        { ...ready.options, format: 'png', quality: 1 }, new AbortController().signal);
      if (isCurrent() && keyRef.current === key) setOriginal({ key, url: URL.createObjectURL(blob) });
    })().catch(() => {
      // The next press tries again.
      if (requestRef.current === key) requestRef.current = null;
    });
  };
  const hold = (next: boolean) => {
    setHeld(next);
    if (next) prepare();
  };
  return { held, hold, prepare, url: original?.key === key ? original.url : null };
}
