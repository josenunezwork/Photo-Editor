import { uprightImageSource } from '@/lib/image/uprightImageSource';
import { ArrowRight, Check, CircleHelp, EyeOff, ImagePlus, Images, X } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';

import { countNoun } from '@/lib/shell/copyFormat';
import { recordedKeptSizeCopyV1 } from '@/lib/automation/recorded/recordedAutomationCopy';
import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import {
  RECORDED_REPLAY_DRAFT_COPY,
  RECORDED_REPLAY_DRAFT_MAX_PHOTOS,
  recordedJudgeFrameSizeV1,
  type RecordedReplayDraftInputV1,
} from '@/lib/automation/recorded/useRecordedReplayDraft';

import { useRecordedReplayDraft } from './useRecordedReplayDraftState';
import { EnergyMark } from '@/ui/primitives/energyMark';
import { energyView } from '@/ui/primitives/energy';

const SPIN_WORKING = energyView('working');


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
/** The sheet's quiet pill action; the file input inside it carries the focus. */
const PICK_ACTION = 'focus-ring-within inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover has-[:disabled]:cursor-default has-[:disabled]:bg-control-fill has-[:disabled]:text-muted';
const THUMB_BOX = 'h-16 w-16 shrink-0 rounded border border-border';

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
  const bitmap = await createImageBitmap(await uprightImageSource(file));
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

/** One thumbnail; its name (Before / After) is its alt text and tooltip, not a caption. */
function Thumb({ label, pixels }: { label: string; pixels: { width: number; height: number; data: Uint8Array | Uint8ClampedArray } }) {
  const url = useMemo(() => pixelsUrl(pixels), [pixels]);
  return url
    ? <img alt={label} className={THUMB_BOX + ' bg-input object-contain'} src={url} title={label} />
    : <div aria-label={label} className={THUMB_BOX} role="img" title={label} />;
}

/** Where the after picture would be when there is none: a dashed box, the full sentence as tooltip and for screen readers. */
function NoAfterThumb({ why }: { why: string }) {
  return (
    <div className={THUMB_BOX + ' grid place-items-center border-dashed text-muted'} data-no-after="" title={why}>
      <EyeOff aria-hidden="true" className="h-4 w-4" />
      <span className="sr-only">{why}</span>
    </div>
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

/**
 * "Try on": a title, [Choose photos…] and a "?" for the explanation; then per photo before → after thumbnails and a tick or a
 * cross with its reason per step. Nothing is saved.
 */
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
  const [helpOpen, setHelpOpen] = useState(false);
  const helpId = useId();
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
    <section aria-label={RECORDED_REPLAY_DRAFT_COPY.title} className="min-w-0 space-y-2 rounded-floating bg-panel-raised p-2.5">
      <div className="flex items-center gap-1.5">
        <Images aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-secondary" />
        <h3 className="text-[12px] font-medium text-primary">{RECORDED_REPLAY_DRAFT_COPY.title}</h3>
        <button
          aria-controls={helpId}
          aria-expanded={helpOpen}
          aria-label={RECORDED_REPLAY_DRAFT_COPY.help}
          className={'btn btn-hit btn-ghost focus-ring mo-press grid h-5 w-5 shrink-0 place-items-center rounded-full transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary ' + (helpOpen ? 'text-primary' : 'text-muted')}
          onClick={() => setHelpOpen((open) => !open)}
          title={RECORDED_REPLAY_DRAFT_COPY.help}
          type="button"
        ><CircleHelp aria-hidden="true" className="h-3.5 w-3.5" /></button>
        <span className="flex-1" />
        <label className={PICK_ACTION} title={progress ?? RECORDED_REPLAY_DRAFT_COPY.body}>
          {busy ? <span aria-hidden="true" className="inline-flex shrink-0"><EnergyMark view={SPIN_WORKING} ask={false} /></span> : <ImagePlus aria-hidden="true" className="h-3 w-3" />}
          {busy ? RECORDED_REPLAY_DRAFT_COPY.trying : RECORDED_REPLAY_DRAFT_COPY.pick}
          <input
            accept="image/*"
            aria-label="Choose photos…"
            className="sr-only"
            disabled={busy || automation.steps.length === 0}
            multiple
            onChange={(event) => { pick(event.currentTarget.files); event.currentTarget.value = ''; }}
            type="file"
          />
        </label>
      </div>
      <p className="text-[11px] leading-4 text-secondary" hidden={!helpOpen} id={helpId}>{RECORDED_REPLAY_DRAFT_COPY.body}</p>
      {/* The count being tried is announced and is the busy control's tooltip; the control itself just says Trying…. */}
      {progress ? <p aria-live="polite" className="sr-only" role="status">{progress}</p> : null}
      {pickedCount > RECORDED_REPLAY_DRAFT_MAX_PHOTOS ? <p className="text-[11px] text-secondary">{'Tried the first ' + String(RECORDED_REPLAY_DRAFT_MAX_PHOTOS) + ' of ' + String(pickedCount) + ' photos.'}</p> : null}
      {unreadable.count > 0 ? <p className="rounded bg-danger-surface px-2.5 py-1.5 text-[12px] text-ai-error-raised" role="alert">{unreadableLabelV1(unreadable.count, unreadable.of)}</p> : null}
      {state.status === 'done' ? (
        <ul className="divide-y divide-border">
          {state.photos.map((photo) => (
            <li aria-label={photo.name} className="flex items-start gap-2 py-1.5 first:pt-0 last:pb-0" key={photo.photoId}>
              <Thumb label={RECORDED_REPLAY_DRAFT_COPY.before} pixels={photo.before} />
              <ArrowRight aria-hidden="true" className="mt-6 h-3 w-3 shrink-0 text-muted" />
              {photo.after ? <Thumb label={RECORDED_REPLAY_DRAFT_COPY.after} pixels={photo.after} />
                : <NoAfterThumb why={photo.steps.some((step) => !step.ok) ? RECORDED_REPLAY_DRAFT_COPY.held : RECORDED_REPLAY_DRAFT_COPY.noAfter} />}
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="truncate text-[11px] text-muted" title={photo.name}>{photo.name}</p>
                <ol className="space-y-0.5">
                  {photo.steps.map((step) => (
                    <li className="flex items-start gap-1 text-[11px] leading-4" data-try-step={step.ok ? 'ok' : 'no'} key={step.stepId}>
                      {step.ok
                        ? <Check aria-hidden="true" className="mt-0.5 h-3 w-3 shrink-0 text-success" />
                        : <X aria-hidden="true" className="mt-0.5 h-3 w-3 shrink-0 text-danger" />}
                      <span className="min-w-0">
                        <span className={step.ok ? 'text-primary' : 'text-secondary'}>{step.say}</span>
                        {step.ok ? <span className="sr-only">{RECORDED_REPLAY_DRAFT_COPY.applies}</span> : <span className="block text-[11px] text-ai-error-raised">{step.reason ?? ''}</span>}
                      </span>
                    </li>
                  ))}
                </ol>
                {photo.keptAt !== undefined ? <p className="pl-4 text-[11px] leading-4 text-secondary">{recordedKeptSizeCopyV1(photo.keptAt)}</p> : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
