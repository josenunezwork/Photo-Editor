import type { HandNatural } from '@/lib/hand/contract';
import type { HandPatch } from '@/lib/hand/patch';
import type { HandCover } from '@/lib/hand/shape';
import type { HandPoint } from '@/lib/hand/snapPath';
import type { PersonClassMaps } from '@/lib/colorOldPhoto/segmentClickedThing';
import type { SwatchPreviewTile } from '@/lib/colorOldPhoto/previewTiles';
import { readSmall, type SeenPhoto } from '@/ui/canvas/restore-old-photo-lazy/photoAsSeen';
import { readOpenPhoto } from '@/ui/canvas/restore-old-photo-lazy/readOpenPhoto';
import { touched } from '@/ui/canvas/hand/handThings';
import type { FinderDownload, FinderUse } from '@/ui/canvas/put-behind-lazy/thingInPicture';
import { selectAskObject, warmAskObjectSelector } from '@/ui/canvas/segmentation-lazy/askObjectSelector';
import type { PromptUnavailableReason } from '@/ui/canvas/segmentation-lazy/promptSegmentationClient';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { useEditorStore } from '@/state/editorStore';

import { COLOR_OLD_PHOTO_COPY as COPY } from './colorOldPhotoCopy';
import ColorOldPhotoWorker from './colorOldPhoto.worker?worker';
import type { ColorOldPhotoWorkerRequest, ColorOldPhotoWorkerResponse, ColorThingSpec, RestMood } from './colorOldPhotoProtocol';

/** Working edge for fast interactive clicks and previews. */
const WORK_EDGE = 1280;
/**
 * The layers of Keep are no larger. They hold color alone and the photo below them its own full-size light, so nothing
 * gets softer, and a photo of 24 megapixels with many colored things stays inside the memory limit.
 */
export const KEEP_EDGE = 3072;
const PEOPLE_SIDE = 256;
const PEOPLE_CLASSES = 6;

/** Fits `rgba` (width x height) into a 256 x 256 square with letterboxing for the bundled multiclass model. */
function letterbox256(rgba: Uint8Array, width: number, height: number) {
  const scale = Math.min(PEOPLE_SIDE / width, PEOPLE_SIDE / height);
  const rw = Math.max(1, Math.round(width * scale)), rh = Math.max(1, Math.round(height * scale));
  const padL = Math.floor((PEOPLE_SIDE - rw) / 2), padT = Math.floor((PEOPLE_SIDE - rh) / 2);
  const out = new Uint8Array(PEOPLE_SIDE * PEOPLE_SIDE * 4);
  for (let y = 0; y < rh; y += 1) {
    const sy = Math.min(height - 1, Math.floor((y + 0.5) * height / rh));
    for (let x = 0; x < rw; x += 1) {
      const sx = Math.min(width - 1, Math.floor((x + 0.5) * width / rw));
      const from = (sy * width + sx) * 4, to = ((padT + y) * PEOPLE_SIDE + padL + x) * 4;
      out[to] = rgba[from]!; out[to + 1] = rgba[from + 1]!; out[to + 2] = rgba[from + 2]!; out[to + 3] = 255;
    }
  }
  return { out, rw, rh, padL, padT };
}

/** Reusable local person-model runtime so the bundled 16 MB model compiles only once per session. */
let cachedRuntimePromise: Promise<import('@/ui/canvas/segmentation-lazy/localSegmentationRuntime').LocalSegmentationRuntime> | null = null;
const sharedLocalRuntime = () => cachedRuntimePromise ??= import('@/ui/canvas/segmentation-lazy/localSegmentationRuntime')
  .then((module) => new module.LocalSegmentationRuntime())
  .catch((error: unknown) => { cachedRuntimePromise = null; throw error; });

/** Runs the bundled offline 6-class person model + sky prior on the working photo. Never downloads anything. */
async function readLocalPriors(rgba: Uint8Array, width: number, height: number, signal: AbortSignal): Promise<{
  readonly person: PersonClassMaps | null;
  readonly sky: { readonly width: number; readonly height: number; readonly alpha8: Uint8Array } | null;
}> {
  try {
    if (signal.aborted) return { person: null, sky: null };
    const runtime = await sharedLocalRuntime();
    if (signal.aborted) return { person: null, sky: null };
    const { out, rw, rh, padL, padT } = letterbox256(rgba, width, height);
    const logits = await runtime.classScores(out, signal);
    if (signal.aborted) return { person: null, sky: null };

    const hair = new Uint8Array(rw * rh);
    const bodySkin = new Uint8Array(rw * rh);
    const faceSkin = new Uint8Array(rw * rh);
    const clothes = new Uint8Array(rw * rh);
    const accessories = new Uint8Array(rw * rh);
    let anyPerson = 0;

    for (let y = 0; y < rh; y += 1) for (let x = 0; x < rw; x += 1) {
      const at = ((padT + y) * PEOPLE_SIDE + padL + x) * PEOPLE_CLASSES;
      let hi = -Infinity, sum = 0;
      for (let k = 0; k < PEOPLE_CLASSES; k += 1) hi = Math.max(hi, logits[at + k]!);
      const exps = [0, 0, 0, 0, 0, 0];
      for (let k = 0; k < PEOPLE_CLASSES; k += 1) { const e = Math.exp(logits[at + k]! - hi); exps[k] = e; sum += e; }
      const dst = y * rw + x;
      hair[dst] = Math.round(exps[1]! / sum * 255);
      bodySkin[dst] = Math.round(exps[2]! / sum * 255);
      faceSkin[dst] = Math.round(exps[3]! / sum * 255);
      clothes[dst] = Math.round(exps[4]! / sum * 255);
      accessories[dst] = Math.round(exps[5]! / sum * 255);
      if (hair[dst]! + bodySkin[dst]! + faceSkin[dst]! + clothes[dst]! > 160) anyPerson += 1;
    }

    const personBase = anyPerson > rw * rh * 0.008 ? { width: rw, height: rh, hair, bodySkin, faceSkin, clothes, accessories } : null;
    let person: PersonClassMaps | null = personBase;

    // For a distant/full-body person (small in the 256px pass), run one zoomed pass around them so face, hair, and clothes separate cleanly.
    if (personBase) {
      let minX = rw, minY = rh, maxX = -1, maxY = -1;
      for (let y = 0; y < rh; y += 1) for (let x = 0; x < rw; x += 1) {
        const i = y * rw + x;
        if (hair[i]! + bodySkin[i]! + faceSkin[i]! + clothes[i]! > 110) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
      const bw = maxX - minX + 1, bh = maxY - minY + 1;
      if (maxX > minX && (bw < rw * 0.55 || bh < rh * 0.70)) {
        const padX = Math.max(8, Math.round(bw * 0.25)), padY = Math.max(8, Math.round(bh * 0.18));
        const cx0 = Math.max(0, Math.floor((minX - padX) * width / rw)), cy0 = Math.max(0, Math.floor((minY - padY) * height / rh));
        const cx1 = Math.min(width, Math.ceil((maxX + 1 + padX) * width / rw)), cy1 = Math.min(height, Math.ceil((maxY + 1 + padY) * height / rh));
        const cw = cx1 - cx0, ch = cy1 - cy0;
        if (cw > 32 && ch > 32) {
          const crop = new Uint8Array(cw * ch * 4);
          for (let y = 0; y < ch; y += 1) {
            const from = ((cy0 + y) * width + cx0) * 4;
            crop.set(rgba.subarray(from, from + cw * 4), y * cw * 4);
          }
          const z = letterbox256(crop, cw, ch);
          const zLogits = await runtime.classScores(z.out, signal);
          if (!signal.aborted) {
            // Upgrade the person maps to 384px wide grid and splice the zoomed person probabilities into the crop box.
            const gw = Math.round(rw * 2), gh = Math.round(rh * 2);
            const up = (src: Uint8Array) => Uint8Array.from({ length: gw * gh }, (_, i) => src[Math.min(rh - 1, Math.floor(Math.floor(i / gw) / 2)) * rw + Math.min(rw - 1, Math.floor((i % gw) / 2))]!);
            const zHair = up(hair), zBody = up(bodySkin), zFace = up(faceSkin), zClothes = up(clothes), zAcc = up(accessories);
            const gx0 = Math.floor(cx0 * gw / width), gy0 = Math.floor(cy0 * gh / height);
            const gx1 = Math.min(gw, Math.ceil(cx1 * gw / width)), gy1 = Math.min(gh, Math.ceil(cy1 * gh / height));
            for (let gy = gy0; gy < gy1; gy += 1) {
              const zy = Math.min(z.rh - 1, Math.max(0, Math.floor(((gy + 0.5) * height / gh - cy0) * z.rh / ch)));
              for (let gx = gx0; gx < gx1; gx += 1) {
                const zx = Math.min(z.rw - 1, Math.max(0, Math.floor(((gx + 0.5) * width / gw - cx0) * z.rw / cw)));
                const at = ((z.padT + zy) * PEOPLE_SIDE + z.padL + zx) * PEOPLE_CLASSES;
                let hi = -Infinity, sum = 0;
                for (let k = 0; k < PEOPLE_CLASSES; k += 1) hi = Math.max(hi, zLogits[at + k]!);
                const exps = [0, 0, 0, 0, 0, 0];
                for (let k = 0; k < PEOPLE_CLASSES; k += 1) { const e = Math.exp(zLogits[at + k]! - hi); exps[k] = e; sum += e; }
                const dst = gy * gw + gx;
                zHair[dst] = Math.round(exps[1]! / sum * 255);
                zBody[dst] = Math.round(exps[2]! / sum * 255);
                zFace[dst] = Math.round(exps[3]! / sum * 255);
                zClothes[dst] = Math.round(exps[4]! / sum * 255);
                zAcc[dst] = Math.round(exps[5]! / sum * 255);
              }
            }
            person = { width: gw, height: gh, hair: zHair, bodySkin: zBody, faceSkin: zFace, clothes: zClothes, accessories: zAcc };
          }
        }
      }
    }

    let sky: { readonly width: number; readonly height: number; readonly alpha8: Uint8Array } | null = null;
    try {
      const foundSky = await runtime.findSky(rgba, width, height, { strictness: 0.55, signal });
      if (foundSky.hasSky) sky = { width, height, alpha8: foundSky.alpha8 };
    } catch {
      // No sky in this photo is normal.
    }
    return { person, sky };
  } catch {
    return { person: null, sky: null };
  }
}

export interface ColorOldPhotoSession {
  readonly photo: SeenPhoto;
  readonly workWidth: number;
  readonly workHeight: number;
  readonly hasPaperTone: boolean;
  /** The photo has colors of its own: what is not clicked keeps them until the person says otherwise. */
  readonly hasColor: boolean;
  segmentAt: (
    docPoint: HandPoint,
    options: {
      readonly baseCover: HandCover | null;
      readonly combine: 'replace' | 'add' | 'subtract';
      readonly existingCovers: readonly { readonly id: string; readonly cover: HandCover }[];
      /** The same thing was clicked again: take all it belongs to. */
      readonly wantsMore: boolean;
      /** What it is said to be, when this click only takes more or less of it: the colors offered stay of that. */
      readonly material: HandNatural | null;
      /** Without the object finder: take what light and texture suggest. */
      readonly guess: boolean;
      readonly onDownload: (progress: FinderDownload) => void;
      readonly signal: AbortSignal;
    },
  ) => Promise<{
    /** False when only the object finder, which is not on this device, could tell. */
    readonly found: boolean;
    readonly finder: FinderUse;
    readonly matchedExistingId: string | null;
    readonly cover: HandCover | null;
    readonly expanded?: boolean;
    readonly guess: HandNatural;
    readonly suggestions: readonly HandNatural[];
    readonly swatchIndex: number;
    readonly previews: readonly SwatchPreviewTile[];
  }>;
  previewsFor: (cover: HandCover, material: HandNatural, signal: AbortSignal) => Promise<readonly SwatchPreviewTile[]>;
  renderThing: (cover: HandCover, above: readonly HandCover[], material: HandNatural | null, hex: string, signal: AbortSignal) => Promise<HandPatch | null>;
  renderRest: (
    things: readonly { readonly cover: HandCover; readonly hex: string; readonly strength: number }[],
    mood: RestMood,
    signal: AbortSignal,
  ) => Promise<HandPatch | null>;
  renderFull: (
    options: {
      readonly things: readonly ColorThingSpec[];
      readonly restEnabled: boolean;
      readonly restMood: RestMood;
      readonly restStrength: number;
    },
    signal: AbortSignal,
    onProgress: (share: number) => void,
  ) => Promise<{ readonly width: number; readonly height: number; readonly thingPatches: readonly { readonly id: string; readonly patch: HandPatch | null }[]; readonly restPatch: HandPatch | null } | null>;
  dispose: () => void;
}

function finderUse(reason: PromptUnavailableReason): FinderUse {
  if (reason === 'offline' || reason === 'download-failed') return reason === 'offline' && !navigator.onLine ? 'offline' : 'download-failed';
  if (reason === 'not-allowed' || reason === 'cancelled') return 'not-here';
  return reason === 'no-object' ? 'used' : 'cannot-run';
}

/** Opens the photo, detects old paper tone and local priors, and starts the background color worker. */
export async function openColorOldPhotoSession(signal: AbortSignal): Promise<ColorOldPhotoSession | string> {
  const opened = await readOpenPhoto(COPY, signal, async (compositor, seen) => {
    const small = await readSmall(compositor, seen, WORK_EDGE, signal);
    return small ? { seen, small } : null;
  });
  if (typeof opened === 'string') return opened;
  if (signal.aborted) return COPY.unread;

  const { seen, small } = opened;
  const workWidth = small.width, workHeight = small.height;
  const rgba = new Uint8Array(small.data.buffer, small.data.byteOffset, small.data.byteLength);
  const sessionAbort = new AbortController();
  const stopPriors = () => sessionAbort.abort();
  signal.addEventListener('abort', stopPriors, { once: true });

  // A key of its own: the pixels are the photo without the words on it, which Ask's finder reads with them.
  const baseSampleKey = `color-old-photo:${seen.document.id}:${seen.document.revision}`;
  let finderRgba: Uint8Array = rgba;
  let hasFinderCopy = false;
  const rawFrame = () => ({ width: workWidth, height: workHeight, data: new Uint8ClampedArray(rgba) });
  const frame = () => ({ width: workWidth, height: workHeight, data: new Uint8ClampedArray(finderRgba) });
  const sampleKey = () => (hasFinderCopy ? `${baseSampleKey}:finder` : baseSampleKey);
  const rawWarmAbort = new AbortController();
  const rawPriorsAbort = new AbortController();
  sessionAbort.signal.addEventListener('abort', () => {
    rawWarmAbort.abort();
    rawPriorsAbort.abort();
  }, { once: true });
  void warmAskObjectSelector({ sampleKey: baseSampleKey, read: async () => rawFrame(), signal: rawWarmAbort.signal }).catch(() => false);

  let worker: Worker;
  try {
    worker = new ColorOldPhotoWorker();
  } catch {
    signal.removeEventListener('abort', stopPriors);
    return COPY.unread;
  }

  let nextId = 1;
  const pending = new Map<number, {
    readonly resolve: (value: ColorOldPhotoWorkerResponse) => void;
    readonly reject: (error: Error) => void;
    readonly onProgress?: (share: number) => void;
  }>();

  worker.onmessage = ({ data }: MessageEvent<ColorOldPhotoWorkerResponse>) => {
    const slot = pending.get(data.id);
    if (!slot) return;
    if (data.kind === 'progress') {
      slot.onProgress?.(data.share);
      return;
    }
    pending.delete(data.id);
    if (data.kind === 'failed') slot.reject(new Error(data.reason));
    else slot.resolve(data);
  };
  worker.onerror = () => {
    for (const slot of pending.values()) slot.reject(new Error(COPY.failed));
    pending.clear();
  };

  const ask = (req: ColorOldPhotoWorkerRequest, transfer: Transferable[] = [], reqSignal?: AbortSignal, onProgress?: (share: number) => void): Promise<ColorOldPhotoWorkerResponse> =>
    new Promise((resolve, reject) => {
      if (reqSignal?.aborted) { reject(new Error('aborted')); return; }
      const onAbort = () => { pending.delete(req.id); reject(new Error('aborted')); };
      reqSignal?.addEventListener('abort', onAbort, { once: true });
      pending.set(req.id, {
        resolve: (value) => { reqSignal?.removeEventListener('abort', onAbort); resolve(value); },
        reject: (err) => { reqSignal?.removeEventListener('abort', onAbort); reject(err); },
        ...(onProgress ? { onProgress } : {}),
      });
      worker.postMessage(req, transfer);
    });

  // Start the worker immediately so the dialog opens and removes paper tone in ~50 ms; load person/sky priors right behind it.
  const initCopy = new Uint8ClampedArray(rgba);
  const initReply = await ask(
    { id: nextId++, kind: 'init', width: workWidth, height: workHeight, pixels: initCopy.buffer, person: null, sky: null },
    [initCopy.buffer],
    signal,
  ).catch(() => null);
  signal.removeEventListener('abort', stopPriors);
  if (!initReply || initReply.kind !== 'inited') {
    sessionAbort.abort();
    worker.terminate();
    return COPY.unread;
  }

  const updatePriors = async (priors: Awaited<ReturnType<typeof readLocalPriors>>) => {
    if (sessionAbort.signal.aborted || (!priors.person && !priors.sky)) return;
    await ask({ id: nextId++, kind: 'update-priors', person: priors.person, sky: priors.sky }, [], sessionAbort.signal).catch(() => undefined);
  };

  const applyFinderCopy = async (pixels: ArrayBuffer) => {
    if (sessionAbort.signal.aborted) return;
    rawWarmAbort.abort();
    rawPriorsAbort.abort();
    finderRgba = new Uint8Array(pixels);
    hasFinderCopy = true;
    void warmAskObjectSelector({ sampleKey: sampleKey(), read: async () => frame(), signal: sessionAbort.signal }).catch(() => false);
    await updatePriors(await readLocalPriors(finderRgba, workWidth, workHeight, sessionAbort.signal));
  };

  const priorsReady = initReply.hasSureFading
    ? (() => {
        rawWarmAbort.abort();
        return ask({ id: nextId++, kind: 'prepare-finder' }, [], sessionAbort.signal)
          .then(async (reply) => {
            if (sessionAbort.signal.aborted) return;
            if (reply.kind === 'prepared-finder' && reply.pixels) {
              await applyFinderCopy(reply.pixels);
              return;
            }
            void warmAskObjectSelector({ sampleKey: baseSampleKey, read: async () => rawFrame(), signal: sessionAbort.signal }).catch(() => false);
            await updatePriors(await readLocalPriors(rgba, workWidth, workHeight, sessionAbort.signal));
          })
          .catch(() => undefined);
      })()
    : (() => {
        // Clean photos start local priors immediately in parallel with the worker's scratch check so startup never stalls.
        const rawPriors = readLocalPriors(rgba, workWidth, workHeight, rawPriorsAbort.signal);
        const finderCheck = ask({ id: nextId++, kind: 'prepare-finder' }, [], sessionAbort.signal).catch(() => null);
        return finderCheck
          .then(async (reply) => {
            if (sessionAbort.signal.aborted) return;
            if (reply && reply.kind === 'prepared-finder' && reply.pixels) {
              await applyFinderCopy(reply.pixels);
              return;
            }
            await updatePriors(await rawPriors);
          })
          .catch(() => undefined);
      })();

  const docW = seen.document.width, docH = seen.document.height;
  const toWork = (p: HandPoint): HandPoint => ({ x: p.x * workWidth / docW, y: p.y * workHeight / docH });

  return {
    photo: seen,
    workWidth,
    workHeight,
    hasPaperTone: initReply.hasPaperTone,
    hasColor: initReply.hasColor,

    async segmentAt(docPoint, { baseCover, combine, existingCovers, wantsMore, material, guess, onDownload, signal: segSignal }) {
      await priorsReady;
      if (segSignal.aborted) throw new Error('aborted');
      const point = toWork(docPoint);
      let finder: FinderUse = 'used';
      const outline = async (mode: 'click' | 'part'): Promise<HandCover | null> => {
        if (finder !== 'used') return null;
        const answer = await selectAskObject({
          sampleKey: sampleKey(), read: frame, docWidth: workWidth, docHeight: workHeight, points: [point], mode, signal: segSignal, onProgress: onDownload,
          readAt: async (edge) => {
            if (hasFinderCopy) return frame();
            const compositor = shopReadyPort()?.renderer();
            return compositor ? readSmall(compositor, seen, edge, segSignal) : null;
          },
        });
        if (!answer.ok) finder = finderUse(answer.reason);
        return answer.ok ? touched(answer.mask, workWidth, point) : null;
      };
      const part = await outline('part'), whole = await outline('click');
      const reply = await ask({
        id: nextId++, kind: 'segment', point, found: part || whole ? { part, whole } : null, wantsMore, baseCover, combine, existingCovers, material,
      }, [], segSignal);
      if (reply.kind !== 'segmented') throw new Error(COPY.failed);
      return { ...reply, finder, found: guess || finder === 'used' || finder === 'cannot-run' || reply.isSure };
    },

    async previewsFor(cover, material, reqSignal) {
      const reply = await ask({ id: nextId++, kind: 'previews', cover, material }, [], reqSignal);
      return reply.kind === 'previews' ? reply.previews : [];
    },

    async renderThing(cover, above, material, hex, reqSignal) {
      const reply = await ask({ id: nextId++, kind: 'render-thing', cover, above, material, hex }, [], reqSignal);
      return reply.kind === 'rendered-thing' ? reply.patch : null;
    },

    async renderRest(things, mood, reqSignal) {
      const reply = await ask({ id: nextId++, kind: 'render-rest', things, mood }, [], reqSignal);
      return reply.kind === 'rendered-rest' ? reply.patch : null;
    },

    async renderFull(options, reqSignal, onProgress) {
      const compositor = shopReadyPort()?.renderer();
      if (!compositor || useEditorStore.getState().document !== seen.document) return null;
      const whole = await readSmall(compositor, seen, KEEP_EDGE, reqSignal);
      if (!whole || reqSignal.aborted) return null;
      const copy = new Uint8ClampedArray(whole.data);
      const reply = await ask({
        id: nextId++, kind: 'render-full',
        fullWidth: whole.width, fullHeight: whole.height, fullPixels: copy.buffer,
        ...options,
      }, [copy.buffer], reqSignal, onProgress);
      return reply.kind === 'rendered-full' ? { width: whole.width, height: whole.height, thingPatches: reply.thingPatches, restPatch: reply.restPatch } : null;
    },

    dispose() {
      sessionAbort.abort();
      pending.clear();
      worker.terminate();
    },
  };
}
