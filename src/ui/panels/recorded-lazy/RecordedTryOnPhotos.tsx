import { useEffect, useMemo, useState } from 'react';

import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import {
  RECORDED_REPLAY_DRAFT_COPY,
  RECORDED_REPLAY_DRAFT_MAX_PHOTOS,
  type RecordedReplayDraftInputV1,
} from '@/lib/automation/recorded/useRecordedReplayDraft';

import { useRecordedReplayDraft } from './useRecordedReplayDraftState';


export { RECORDED_PICTURE_COPY } from './recordedPictureCopy';

const THUMB_EDGE = 160;
const SMALL_BUTTON = 'focus-ring cursor-pointer rounded border border-border bg-input px-2 py-0.5 text-[11px] text-secondary hover:bg-hover hover:text-primary';

/** Decodes a picked file to a small RGBA thumbnail in the browser. */
export async function decodeRecordedTryPhotoV1(file: File): Promise<RecordedReplayDraftInputV1> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, THUMB_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error(RECORDED_REPLAY_DRAFT_COPY.unreadable);
    context.drawImage(bitmap, 0, 0, width, height);
    const data = new Uint8Array(context.getImageData(0, 0, width, height).data.buffer);
    return { photoId: `${file.name}:${file.size.toString()}:${file.lastModified.toString()}`, name: file.name, pixels: { width, height, data } };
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

/** "Try on 3 photos": before/after thumbnails and a ✓ or ✗ with its reason per step. Nothing is saved. */
export function RecordedTryOnPhotos({ automation, decode = decodeRecordedTryPhotoV1 }: {
  automation: RecordedAutomationV1;
  decode?: (file: File) => Promise<RecordedReplayDraftInputV1>;
}) {
  const { state, tryOn } = useRecordedReplayDraft(automation);
  const [unreadable, setUnreadable] = useState(0);
  useEffect(() => setUnreadable(0), [automation]);
  const pick = (files: FileList | File[] | null) => {
    const chosen = Array.from(files ?? []).slice(0, RECORDED_REPLAY_DRAFT_MAX_PHOTOS);
    if (chosen.length === 0) return;
    void Promise.allSettled(chosen.map((file) => decode(file))).then((results) => {
      const inputs = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
      setUnreadable(results.length - inputs.length);
      if (inputs.length > 0) tryOn(inputs);
    });
  };
  return (
    <section aria-label={RECORDED_REPLAY_DRAFT_COPY.title} className="space-y-1 rounded border border-border p-2">
      <h3 className="text-[12px] text-primary">{RECORDED_REPLAY_DRAFT_COPY.title}</h3>
      <p className="text-[11px] text-secondary">{RECORDED_REPLAY_DRAFT_COPY.body}</p>
      <label className={SMALL_BUTTON + ' inline-block'}>
        {state.status === 'trying' ? RECORDED_REPLAY_DRAFT_COPY.trying : RECORDED_REPLAY_DRAFT_COPY.pick}
        <input
          accept="image/*"
          aria-label={RECORDED_REPLAY_DRAFT_COPY.pick}
          className="sr-only"
          disabled={state.status === 'trying' || automation.steps.length === 0}
          multiple
          onChange={(event) => { pick(event.currentTarget.files); event.currentTarget.value = ''; }}
          type="file"
        />
      </label>
      {unreadable > 0 ? <p className="text-[11px] text-secondary" role="status">{RECORDED_REPLAY_DRAFT_COPY.unreadable}</p> : null}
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
                      <span>{' · ' + (step.ok ? RECORDED_REPLAY_DRAFT_COPY.applies : step.reason ?? '')}</span>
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
