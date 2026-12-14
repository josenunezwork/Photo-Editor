import { useEffect, useMemo, useState } from 'react';

import { countNoun } from '@/lib/shell/copyFormat';
import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import {
  RECORDED_REPLAY_DRAFT_COPY,
  RECORDED_REPLAY_DRAFT_MAX_PHOTOS,
  recordedJudgeFrameSizeV1,
  type RecordedReplayDraftInputV1,
} from '@/lib/automation/recorded/useRecordedReplayDraft';

import { useRecordedReplayDraft } from './useRecordedReplayDraftState';


export { RECORDED_PICTURE_COPY } from './recordedPictureCopy';

export function tryingLabelV1(count: number): string {
  return 'Trying on ' + countNoun(count, 'photo') + '…';
}

/** A clear error naming how many picked photos could not be opened. */
export function unreadableLabelV1(count: number, of: number): string {
  if (count >= of) return of === 1 ? 'The photo could not be read.' : 'None of the ' + countNoun(of, 'photo') + ' could be read.';
  return countNoun(count, 'photo') + ' could not be read.';
}

const THUMB_EDGE = 160;
/** The people check's working frame, as the run's. */
const RECORDED_TRY_WORKING_EDGE = 768;
const SMALL_BUTTON = 'focus-ring-within cursor-pointer rounded border border-border bg-input px-2 py-0.5 text-[11px] text-secondary hover:bg-hover hover:text-primary';

function drawSized(bitmap: ImageBitmap, width: number, height: number): { width: number; height: number; data: Uint8Array } {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error(RECORDED_REPLAY_DRAFT_COPY.unreadable);
  context.drawImage(bitmap, 0, 0, width, height);
  return { width, height, data: new Uint8Array(context.getImageData(0, 0, width, height).data.buffer) };
}

function drawAt(bitmap: ImageBitmap, edge: number): { width: number; height: number; data: Uint8Array } {
  const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
  return drawSized(bitmap, Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
}

/**
 * Decodes a picked file to a small RGBA thumbnail in the browser, with the photo's own size, a working-size copy for
 * the people check, and the run's own analysis frame (`recordedJudgeFrameSizeV1`), on which the product is judged.
 */
export async function decodeRecordedTryPhotoV1(file: File): Promise<RecordedReplayDraftInputV1> {
  const bitmap = await createImageBitmap(file);
  try {
    const pixels = drawAt(bitmap, THUMB_EDGE);
    const judge = recordedJudgeFrameSizeV1(bitmap.width, bitmap.height);
    // The photo's own size goes with the thumbnail: the automation is bound and judged at that size.
    return { photoId: `${file.name}:${file.size.toString()}:${file.lastModified.toString()}`, name: file.name, pixels,
      working: drawAt(bitmap, RECORDED_TRY_WORKING_EDGE), judge: drawSized(bitmap, judge.width, judge.height),
      photoSize: { width: bitmap.width, height: bitmap.height } };
  } finally {
    bitmap.close();
  }
}

/** RGBA pixels as a data URL for an <img>; null where there is no canvas (tests). */
function pixelsUrl(pixels: { width: number; height: number; data: Uint8Array | Uint8ClampedArray }): string | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = pixels.width;
  canvas.height = pixels.height;
  let context: CanvasRenderingContext2D | null = null;
  try { context = canvas.getContext('2d'); } catch { return null; }
  if (!context) return null;
  context.putImageData(new ImageData(Uint8ClampedArray.from(pixels.data), pixels.width, pixels.height), 0, 0);
  return canvas.toDataURL('image/png');
}

function Thumb({ label, pixels }: { label: string; pixels: { width: number; height: number; data: Uint8Array | Uint8ClampedArray } }) {
  const url = useMemo(() => pixelsUrl(pixels), [pixels]);
  return (
    <figure className="space-y-0.5">
      {url ? <img alt={label} className="h-20 w-20 rounded border border-border object-contain" src={url} /> : <div aria-label={label} className="h-20 w-20 rounded border border-border" role="img" />}
      <figcaption className="text-[10px] text-secondary">{label}</figcaption>
    </figure>
  );
}

/** A photo that has not opened by then counts as unreadable, so Try always finishes. */
export const RECORDED_TRY_DECODE_TIMEOUT_MS = 20_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(RECORDED_REPLAY_DRAFT_COPY.unreadable)), ms);
    promise.then(
      (value) => { window.clearTimeout(timer); resolve(value); },
      (error: unknown) => { window.clearTimeout(timer); reject(error instanceof Error ? error : new Error(String(error))); },
    );
  });
}

/** "Try on 3 photos": before/after thumbnails and a ✓ or ✗ with its reason per step. Nothing is saved. */
export function RecordedTryOnPhotos({ automation, decode = decodeRecordedTryPhotoV1, decodeTimeoutMs = RECORDED_TRY_DECODE_TIMEOUT_MS }: {
  automation: RecordedAutomationV1;
  decode?: (file: File) => Promise<RecordedReplayDraftInputV1>;
  decodeTimeoutMs?: number;
}) {
  const { state, tryOn } = useRecordedReplayDraft(automation);
  const [unreadable, setUnreadable] = useState({ count: 0, of: 0 });
  // Photos picked and still being opened, so the card shows progress the moment the picker closes.
  const [opening, setOpening] = useState(0);
  // How many photos were picked, when that is more than the limit, so the card can say some were left out.
  const [pickedCount, setPickedCount] = useState(0);
  useEffect(() => { setUnreadable({ count: 0, of: 0 }); setPickedCount(0); }, [automation]);
  const pick = (files: FileList | File[] | null) => {
    const picked = Array.from(files ?? []);
    const chosen = picked.slice(0, RECORDED_REPLAY_DRAFT_MAX_PHOTOS);
    if (chosen.length === 0) return;
    setPickedCount(picked.length);
    setUnreadable({ count: 0, of: 0 });
    setOpening(chosen.length);
    void Promise.allSettled(chosen.map((file) => withTimeout(decode(file), decodeTimeoutMs))).then((results) => {
      const inputs = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
      setOpening(0);
      setUnreadable({ count: results.length - inputs.length, of: results.length });
      if (inputs.length > 0) tryOn(inputs);
    });
  };
  const busy = opening > 0 || state.status === 'trying';
  const progress = opening > 0 ? tryingLabelV1(opening) : state.status === 'trying' ? RECORDED_REPLAY_DRAFT_COPY.trying : null;
  return (
    <section aria-label={RECORDED_REPLAY_DRAFT_COPY.title} className="space-y-1 rounded border border-border p-2">
      <h3 className="text-[12px] text-primary">{RECORDED_REPLAY_DRAFT_COPY.title}</h3>
      <p className="text-[11px] text-secondary">{RECORDED_REPLAY_DRAFT_COPY.body}</p>
      <label className={SMALL_BUTTON + ' inline-block'}>
        {busy ? RECORDED_REPLAY_DRAFT_COPY.trying : RECORDED_REPLAY_DRAFT_COPY.pick}
        <input
          accept="image/*"
          aria-label={RECORDED_REPLAY_DRAFT_COPY.pick}
          className="sr-only"
          disabled={busy || automation.steps.length === 0}
          multiple
          onChange={(event) => { pick(event.currentTarget.files); event.currentTarget.value = ''; }}
          type="file"
        />
      </label>
      {progress ? <p aria-live="polite" className="text-[11px] text-secondary" role="status">{progress}</p> : null}
      {pickedCount > RECORDED_REPLAY_DRAFT_MAX_PHOTOS ? <p className="text-[11px] text-secondary">{'Tried the first ' + String(RECORDED_REPLAY_DRAFT_MAX_PHOTOS) + ' of ' + String(pickedCount) + ' photos.'}</p> : null}
      {unreadable.count > 0 ? <p className="text-[11px] text-danger" role="alert">{unreadableLabelV1(unreadable.count, unreadable.of)}</p> : null}
      {state.status === 'done' ? (
        <ul className="space-y-2">
          {state.photos.map((photo) => (
            <li aria-label={photo.name} className="flex gap-2 rounded border border-border p-1" key={photo.photoId}>
              <Thumb label={RECORDED_REPLAY_DRAFT_COPY.before} pixels={photo.before} />
              {photo.after ? <Thumb label={RECORDED_REPLAY_DRAFT_COPY.after} pixels={photo.after} /> : null}
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="truncate text-[11px] text-primary">{photo.name}</p>
                {photo.after ? null : <p className="text-[10px] text-secondary">{RECORDED_REPLAY_DRAFT_COPY.noAfter}</p>}
                <ol className="space-y-0.5">
                  {photo.steps.map((step) => (
                    <li className="text-[11px] text-secondary" key={step.stepId}>
                      <span aria-hidden="true">{step.ok ? '✓ ' : '✗ '}</span>
                      <span className="text-primary">{step.say}</span>
                      {step.ok ? <span className="sr-only">{RECORDED_REPLAY_DRAFT_COPY.applies}</span> : <span>{' · ' + (step.reason ?? '')}</span>}
                    </li>
                  ))}
                </ol>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
