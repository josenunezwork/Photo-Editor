import { measureLocalRemovalShadow } from '@/lib/automation/generalImage/localRemovalShadow';
import { carryLight } from '@/lib/fill/carriedLight';
import { dilate } from '@/lib/marketplace/morphology';
import { checkMarkAgainstPhoto, promptMaskTouchesBackground } from '@/lib/segmentation/sam2MaskSelection';
import { clearDroppedMaskCells, keepClickedMaskPart } from '@/lib/selection/clickedMaskPart';
import { maskContourPaths } from '@/lib/selection/maskContourPath';
import { edgeFromPhoto } from '@/ui/canvas/put-behind-lazy/inFrontEdge';

import {
  applyWorkHoleFillToFullMask,
  buildFilledPatch,
  buildHoleFillJob,
  buildThingSprite,
  computeShadowAlpha,
  extractDefringeCrop,
  fillSmallInteriorHoles,
  resampleByteMaskToFloat,
  resampleMask,
  type HoleFillJob,
  type PixelRect,
  type RgbaImage,
  type ThingSprite,
} from './moveThingExtraction';
import type { MoveThingWorkerRequest, MoveThingWorkerResponse, TransferSprite } from './moveThingWorkerProtocol';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<MoveThingWorkerRequest>) => void) | null;
  postMessage: (message: MoveThingWorkerResponse, transfer?: Transferable[]) => void;
};

let workPhoto: RgbaImage | null = null;
let fullPhoto: RgbaImage | null = null;

interface PickState {
  readonly token: number;
  readonly docW: number;
  readonly docH: number;
  fullMask: Float32Array;
  refinedMask: Float32Array | null;
  workMask: Float32Array;
  workShadowMask: Uint8Array | null;
  litSurface: { readonly rect: PixelRect; readonly rgba: Uint8ClampedArray } | null;
  workFillJob: HoleFillJob | null;
  fullFillJob: HoleFillJob | null;
}

let pick: PickState | null = null;
let refineAbort: AbortController | null = null;

function isReasonableThingMask(mask: Float32Array): boolean {
  let count = 0;
  for (let i = 0; i < mask.length; i += 1) if (mask[i]! >= 0.5) count += 1;
  const share = count / Math.max(1, mask.length);
  return count >= 32 && share <= 0.85;
}

function packSprite(sprite: ThingSprite): { readonly payload: TransferSprite; readonly transfer: Transferable[] } {
  const copy = sprite.rgba.byteOffset === 0 && sprite.rgba.byteLength === sprite.rgba.buffer.byteLength
    ? sprite.rgba
    : sprite.rgba.slice();
  const buf = copy.buffer as ArrayBuffer;
  return {
    payload: { rect: sprite.rect, rgba: buf, footX: sprite.footX, footY: sprite.footY, hasShadow: sprite.hasShadow },
    transfer: [buf],
  };
}

function buildFullShadowMask(shadowMask: Uint8Array, workW: number, workH: number, docW: number, docH: number): Uint8Array {
  if (workW === docW && workH === docH) return shadowMask;
  const float = resampleByteMaskToFloat(shadowMask, workW, workH, docW, docH);
  const out = new Uint8Array(float.length);
  for (let i = 0; i < float.length; i += 1) if (float[i]! >= 0.35) out[i] = 255;
  return out;
}

function buildWorkPreview(state: PickState, defringeTiles?: readonly import('@/lib/selection/cutoutEdgeColor').CutoutEdgeTile[] | null): ThingSprite | null {
  if (!workPhoto) return null;
  const shadowAlpha = state.workShadowMask
    ? computeShadowAlpha(workPhoto, state.workMask, state.workShadowMask, state.litSurface)
    : null;
  return buildThingSprite(workPhoto, state.workMask, shadowAlpha, defringeTiles);
}

async function handle(req: MoveThingWorkerRequest): Promise<void> {
  switch (req.kind) {
    case 'set-work-photo': {
      workPhoto = { width: req.width, height: req.height, data: new Uint8Array(req.rgba) };
      scope.postMessage({ kind: 'ack', id: req.id });
      return;
    }
    case 'set-full-photo': {
      fullPhoto = { width: req.width, height: req.height, data: new Uint8Array(req.rgba) };
      scope.postMessage({ kind: 'ack', id: req.id });
      return;
    }
    case 'clear-pick': {
      refineAbort?.abort();
      refineAbort = null;
      if (!pick || pick.token <= req.token) pick = null;
      scope.postMessage({ kind: 'ack', id: req.id });
      return;
    }
    case 'prepare-pick': {
      refineAbort?.abort();
      refineAbort = null;
      if (!workPhoto) {
        scope.postMessage({ kind: 'pick-prepared', id: req.id, ok: false });
        return;
      }
      let rawMask = new Float32Array(req.mask);
      const { maskW, maskH, docW, docH, click } = req;

      if (click && maskW === docW && maskH === docH) {
        const part = keepClickedMaskPart(rawMask, docW, docH, click);
        if (!part.found) {
          scope.postMessage({ kind: 'pick-prepared', id: req.id, ok: false });
          return;
        }
        rawMask = part.mask;
      }

      if (req.checkBackgroundEdges && promptMaskTouchesBackground(rawMask, maskW, maskH)) {
        scope.postMessage({ kind: 'pick-prepared', id: req.id, ok: false });
        return;
      }

      if (req.checkPhoto && click) {
        const small = new Uint8Array(workPhoto.width * workPhoto.height);
        for (let y = 0; y < workPhoto.height; y += 1) {
          const sy = Math.min(maskH - 1, Math.floor(((y + 0.5) * maskH) / workPhoto.height)) * maskW;
          for (let x = 0; x < workPhoto.width; x += 1) {
            const sx = Math.min(maskW - 1, Math.floor(((x + 0.5) * maskW) / workPhoto.width));
            if (rawMask[sy + sx]! >= 0.5) small[y * workPhoto.width + x] = 255;
          }
        }
        const before = small.slice();
        const check = checkMarkAgainstPhoto(
          small,
          workPhoto.data,
          workPhoto.width,
          workPhoto.height,
          { x: (click.x * workPhoto.width) / docW, y: (click.y * workPhoto.height) / docH },
        );
        if (check.verdict === 'background') {
          scope.postMessage({ kind: 'pick-prepared', id: req.id, ok: false });
          return;
        }
        if (check.dropped > 0) {
          if (!small.some((v) => v > 0)) {
            scope.postMessage({ kind: 'pick-prepared', id: req.id, ok: false });
            return;
          }
          rawMask = clearDroppedMaskCells(rawMask, maskW, maskH, small, before, workPhoto.width, workPhoto.height);
          const again = keepClickedMaskPart(rawMask, maskW, maskH, click);
          if (again.found) rawMask = again.mask;
        }
      }

      const workBefore = maskW === workPhoto.width && maskH === workPhoto.height
        ? rawMask
        : resampleMask(rawMask, maskW, maskH, workPhoto.width, workPhoto.height);
      if (!isReasonableThingMask(workBefore)) {
        scope.postMessage({ kind: 'pick-prepared', id: req.id, ok: false });
        return;
      }

      // Fill small interior holes ONLY on the work grid (<= 1024 px), then apply any filled hole cells to fullMask.
      const workMask = fillSmallInteriorHoles(workBefore, workPhoto.width, workPhoto.height);
      const baseFull = maskW === docW && maskH === docH
        ? rawMask
        : resampleMask(workMask, workPhoto.width, workPhoto.height, docW, docH);
      const fullMask = maskW === docW && maskH === docH
        ? applyWorkHoleFillToFullMask(baseFull, docW, docH, workBefore, workMask, workPhoto.width, workPhoto.height)
        : baseFull;

      const previewSprite = buildThingSprite(workPhoto, workMask, null);
      if (!previewSprite) {
        scope.postMessage({ kind: 'pick-prepared', id: req.id, ok: false });
        return;
      }

      const paths = maskContourPaths(workMask, workPhoto.width, workPhoto.height, undefined, { docWidth: docW, docHeight: docH });
      const outlinePath = paths.map((p) => p.d).join('');

      pick = {
        token: req.token,
        docW,
        docH,
        fullMask,
        refinedMask: null,
        workMask,
        workShadowMask: null,
        litSurface: null,
        workFillJob: null,
        fullFillJob: null,
      };

      const workMaskCopy = workMask.slice();
      const packed = packSprite(previewSprite);
      scope.postMessage(
        {
          kind: 'pick-prepared',
          id: req.id,
          ok: true,
          workMask: workMaskCopy.buffer as ArrayBuffer,
          workW: workPhoto.width,
          workH: workPhoto.height,
          outlinePath,
          previewSprite: packed.payload,
        },
        [workMaskCopy.buffer as ArrayBuffer, ...packed.transfer],
      );
      return;
    }
    case 'detect-shadow': {
      if (!pick || pick.token !== req.token || !workPhoto) {
        scope.postMessage({ kind: 'shadow-detected', id: req.id, hasShadow: false, previewSprite: null });
        return;
      }
      const body = new Uint8Array(pick.workMask.length);
      for (let i = 0; i < body.length; i += 1) if (pick.workMask[i]! >= 0.2) body[i] = 1;
      const dilated = dilate(body, workPhoto.width, workPhoto.height, 2);
      const core = new Uint8Array(dilated.length);
      for (let i = 0; i < core.length; i += 1) if (dilated[i]) core[i] = 255;

      const shadowMask = measureLocalRemovalShadow({
        source: { width: workPhoto.width, height: workPhoto.height, data: workPhoto.data },
        core,
        bound: null,
        protectedMask: null,
      });
      if (!pick || pick.token !== req.token) {
        scope.postMessage({ kind: 'shadow-detected', id: req.id, hasShadow: false, previewSprite: null });
        return;
      }
      pick.workShadowMask = shadowMask;
      if (!shadowMask) {
        scope.postMessage({ kind: 'shadow-detected', id: req.id, hasShadow: false, previewSprite: null });
        return;
      }
      const preview = buildWorkPreview(pick);
      if (!preview) {
        scope.postMessage({ kind: 'shadow-detected', id: req.id, hasShadow: false, previewSprite: null });
        return;
      }
      const packed = packSprite(preview);
      scope.postMessage({ kind: 'shadow-detected', id: req.id, hasShadow: preview.hasShadow, previewSprite: packed.payload }, packed.transfer);
      return;
    }
    case 'build-work-fill': {
      if (!pick || pick.token !== req.token || !workPhoto) {
        scope.postMessage({ kind: 'fill-job', id: req.id, job: null });
        return;
      }
      const job = buildHoleFillJob(workPhoto, pick.workMask, pick.workShadowMask, {
        rimOverride: req.rimOverride,
        margin: req.margin,
      });
      pick.workFillJob = job;
      if (!job) {
        scope.postMessage({ kind: 'fill-job', id: req.id, job: null });
        return;
      }
      const pixels = new Uint8ClampedArray(job.original);
      const state = new Uint8Array(job.state);
      scope.postMessage(
        { kind: 'fill-job', id: req.id, job: { region: job.region, changed: job.changed, pixels: pixels.buffer, state: state.buffer } },
        [pixels.buffer, state.buffer],
      );
      return;
    }
    case 'finish-work-fill': {
      if (!pick || pick.token !== req.token || !pick.workFillJob) {
        scope.postMessage({ kind: 'work-fill-finished', id: req.id, patch: null, previewSprite: null });
        return;
      }
      const filled = new Uint8ClampedArray(req.filled);
      const patch = buildFilledPatch(pick.workFillJob, filled);
      pick.litSurface = { rect: pick.workFillJob.region, rgba: filled };
      const patchBuf = patch.rgba.buffer as ArrayBuffer;
      const transfer: Transferable[] = [patchBuf];
      let packedSprite: TransferSprite | null = null;
      if (pick.workShadowMask) {
        const upgraded = buildWorkPreview(pick);
        if (upgraded) {
          const packed = packSprite(upgraded);
          packedSprite = packed.payload;
          transfer.push(...packed.transfer);
        }
      }
      scope.postMessage(
        { kind: 'work-fill-finished', id: req.id, patch: { rect: patch.rect, rgba: patchBuf }, previewSprite: packedSprite },
        transfer,
      );
      return;
    }
    case 'prepare-defringe-crop': {
      if (!pick || pick.token !== req.token) {
        scope.postMessage({ kind: 'defringe-crop', id: req.id, crop: null });
        return;
      }
      const photo = req.grid === 'work' ? workPhoto : (fullPhoto ?? workPhoto);
      const mask = req.grid === 'work' ? pick.workMask : (pick.refinedMask ?? pick.fullMask);
      if (!photo || mask.length !== photo.width * photo.height) {
        scope.postMessage({ kind: 'defringe-crop', id: req.id, crop: null });
        return;
      }
      const crop = extractDefringeCrop(photo, mask);
      if (!crop) {
        scope.postMessage({ kind: 'defringe-crop', id: req.id, crop: null });
        return;
      }
      const rgbaBuf = crop.rgba.buffer as ArrayBuffer;
      const maskBuf = crop.mask.buffer as ArrayBuffer;
      scope.postMessage(
        { kind: 'defringe-crop', id: req.id, crop: { x: crop.x, y: crop.y, width: crop.width, height: crop.height, rgba: rgbaBuf, mask: maskBuf } },
        [rgbaBuf, maskBuf],
      );
      return;
    }
    case 'upgrade-preview-sprite': {
      if (!pick || pick.token !== req.token) {
        scope.postMessage({ kind: 'sprite', id: req.id, sprite: null });
        return;
      }
      const sprite = buildWorkPreview(pick, req.defringeTiles);
      if (!sprite) {
        scope.postMessage({ kind: 'sprite', id: req.id, sprite: null });
        return;
      }
      const packed = packSprite(sprite);
      scope.postMessage({ kind: 'sprite', id: req.id, sprite: packed.payload }, packed.transfer);
      return;
    }
    case 'refine-edge': {
      const target = pick;
      const photo = fullPhoto ?? workPhoto;
      if (!target || target.token !== req.token || !photo || target.fullMask.length !== photo.width * photo.height) {
        scope.postMessage({ kind: 'refined', id: req.id, ok: false });
        return;
      }
      if (!req.refine) {
        target.refinedMask = target.fullMask;
        scope.postMessage({ kind: 'refined', id: req.id, ok: true });
        return;
      }
      refineAbort?.abort();
      const controller = new AbortController();
      refineAbort = controller;
      try {
        const refined = await edgeFromPhoto(target.fullMask, photo, null, controller.signal);
        if (controller.signal.aborted || pick !== target) {
          scope.postMessage({ kind: 'refined', id: req.id, ok: false });
          return;
        }
        if (refined !== target.fullMask) {
          const { width, height } = photo;
          const maxErode = Math.max(3, Math.min(8, Math.round(Math.max(width, height) * 0.0025)));
          const outside = new Uint8Array(target.fullMask.length);
          for (let i = 0; i < outside.length; i += 1) if (target.fullMask[i]! < 0.5) outside[i] = 1;
          const nearEdge = dilate(outside, width, height, maxErode);
          const guarded = refined.slice();
          for (let i = 0; i < guarded.length; i += 1) {
            if (!nearEdge[i] && target.fullMask[i]! >= 0.5 && guarded[i]! < target.fullMask[i]!) {
              guarded[i] = target.fullMask[i]!;
            }
          }
          target.refinedMask = guarded;
        } else {
          target.refinedMask = refined;
        }
        scope.postMessage({ kind: 'refined', id: req.id, ok: true });
      } catch {
        target.refinedMask = target.fullMask;
        scope.postMessage({ kind: 'refined', id: req.id, ok: pick === target && !controller.signal.aborted });
      } finally {
        if (refineAbort === controller) refineAbort = null;
      }
      return;
    }
    case 'build-full-fill': {
      const photo = fullPhoto ?? workPhoto;
      if (!pick || pick.token !== req.token || !photo) {
        scope.postMessage({ kind: 'fill-job', id: req.id, job: null });
        return;
      }
      let holeMask = pick.fullMask;
      const refined = pick.refinedMask;
      if (refined && refined !== holeMask && refined.length === holeMask.length) {
        const union = new Float32Array(holeMask.length);
        for (let i = 0; i < union.length; i += 1) union[i] = Math.max(holeMask[i]!, refined[i]!);
        holeMask = union;
      }
      const shadowFull = pick.workShadowMask && workPhoto
        ? buildFullShadowMask(pick.workShadowMask, workPhoto.width, workPhoto.height, photo.width, photo.height)
        : null;
      const job = buildHoleFillJob(photo, holeMask, shadowFull, { margin: req.margin });
      pick.fullFillJob = job;
      if (!job) {
        scope.postMessage({ kind: 'fill-job', id: req.id, job: null });
        return;
      }
      const pixels = new Uint8ClampedArray(job.original);
      const state = new Uint8Array(job.state);
      scope.postMessage(
        { kind: 'fill-job', id: req.id, job: { region: job.region, changed: job.changed, pixels: pixels.buffer, state: state.buffer } },
        [pixels.buffer, state.buffer],
      );
      return;
    }
    case 'finish-full-fill': {
      if (!pick || pick.token !== req.token || !pick.fullFillJob) {
        scope.postMessage({ kind: 'full-fill-finished', id: req.id, patch: null });
        return;
      }
      const job = pick.fullFillJob;
      const filled = new Uint8ClampedArray(req.filled);
      if (req.fillKind === 'texture') {
        carryLight({ width: job.region.w, height: job.region.h, data: filled }, job.state, null);
      }
      const patch = buildFilledPatch(job, filled);
      const buf = patch.rgba.buffer as ArrayBuffer;
      scope.postMessage({ kind: 'full-fill-finished', id: req.id, patch: { rect: patch.rect, rgba: buf } }, [buf]);
      return;
    }
    case 'build-full-sprite': {
      const photo = fullPhoto ?? workPhoto;
      if (!pick || pick.token !== req.token || !photo || !workPhoto) {
        scope.postMessage({ kind: 'sprite', id: req.id, sprite: null });
        return;
      }
      const mask = pick.refinedMask ?? pick.fullMask;
      let shadowAlpha: Float32Array | null = null;
      if (pick.workShadowMask) {
        const workAlpha = computeShadowAlpha(workPhoto, pick.workMask, pick.workShadowMask, pick.litSurface);
        shadowAlpha = photo.width === workPhoto.width && photo.height === workPhoto.height
          ? workAlpha
          : resampleMask(workAlpha, workPhoto.width, workPhoto.height, photo.width, photo.height);
      }
      const sprite = buildThingSprite(photo, mask, shadowAlpha, req.defringeTiles);
      if (!sprite) {
        scope.postMessage({ kind: 'sprite', id: req.id, sprite: null });
        return;
      }
      const packed = packSprite(sprite);
      scope.postMessage({ kind: 'sprite', id: req.id, sprite: packed.payload }, packed.transfer);
      return;
    }
  }
}

scope.onmessage = (event) => {
  void handle(event.data).catch((error: unknown) => {
    scope.postMessage({
      kind: 'error',
      id: event.data.id,
      message: error instanceof Error ? error.message : 'Move a Thing worker failed.',
    });
  });
};
