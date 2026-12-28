import { coverUnder } from '@/lib/colorOldPhoto/coverUnder';
import { hexToLinearRgb, inspectOldPaperTone } from '@/lib/colorOldPhoto/materialSwatches';
import { hasFinderFading, prepareFinderPhoto } from '@/lib/colorOldPhoto/prepareFinderPhoto';
import { renderThingPreviews } from '@/lib/colorOldPhoto/previewTiles';
import { combineCovers, connectedCoverAt, coverIoU, scaleCoverToPhoto, segmentClickedThing, type ClickedThingHints } from '@/lib/colorOldPhoto/segmentClickedThing';
import { quietRestTone, renderNaturalTintPatch, renderRestOfPhotoPatch } from '@/lib/hand/naturalTint';
import type { HandPatch } from '@/lib/hand/patch';
import type { HandCover } from '@/lib/hand/shape';
import type { HandPhoto } from '@/lib/hand/snapPath';
import type { Fading } from '@/lib/restoreOldPhoto/findFading';

import type { ColorOldPhotoWorkerRequest, ColorOldPhotoWorkerResponse } from './colorOldPhotoProtocol';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ColorOldPhotoWorkerRequest>) => void) | null;
  postMessage: (message: ColorOldPhotoWorkerResponse, transfer?: Transferable[]) => void;
};

let workRaw: HandPhoto | null = null;
let workNeutral: HandPhoto | null = null;
let workFinder: HandPhoto | null = null;
let workFading: Fading | undefined;
let hints: ClickedThingHints = {};
let paperRemoved = false;
let hasColor = false;

const activePhoto = (): HandPhoto | null => (paperRemoved ? workNeutral : workRaw);

/** Builds the combined coverage map (0..1) of all active colored things at `photo` size. */
function buildCoveredMap(photo: HandPhoto, covers: readonly { readonly cover: HandCover; readonly strength: number }[]): Float32Array {
  const { width, height } = photo;
  const covered = new Float32Array(width * height);
  for (const { cover, strength } of covers) {
    if (!(strength > 0.005)) continue;
    const { rect, data } = cover;
    for (let y = 0; y < rect.h; y += 1) {
      const py = rect.y + y;
      if (py < 0 || py >= height) continue;
      const row = py * width, srcRow = y * rect.w;
      for (let x = 0; x < rect.w; x += 1) {
        const px = rect.x + x;
        if (px < 0 || px >= width) continue;
        const v = data[srcRow + x]! * strength;
        if (v > covered[row + px]!) covered[row + px] = v;
      }
    }
  }
  return covered;
}

scope.onmessage = ({ data: req }) => {
  try {
    if (req.kind === 'tint') {
      const patch = renderNaturalTintPatch(req.photo, req.cover, req.options);
      scope.postMessage({ id: req.id, kind: 'rendered-thing', patch }, patch ? [patch.data.buffer as ArrayBuffer] : []);
      return;
    }

    if (req.kind === 'init') {
      workRaw = { width: req.width, height: req.height, data: new Uint8ClampedArray(req.pixels) };
      workFinder = null;
      const inspected = inspectOldPaperTone(workRaw);
      workNeutral = inspected.neutral;
      workFading = inspected.fading;
      hasColor = inspected.hasColor;
      paperRemoved = inspected.hasPaperTone && !hasColor;
      hints = { person: req.person, sky: req.sky };
      scope.postMessage({ id: req.id, kind: 'inited', hasPaperTone: inspected.hasPaperTone, hasColor, hasSureFading: hasFinderFading(inspected.fading) });
      return;
    }

    if (req.kind === 'prepare-finder') {
      if (!workRaw) {
        scope.postMessage({ id: req.id, kind: 'prepared-finder', pixels: null });
        return;
      }
      const prepared = prepareFinderPhoto(workRaw, workFading);
      workFinder = prepared.changed ? prepared.photo : null;
      if (prepared.changed) {
        const copy = new Uint8ClampedArray(prepared.photo.data);
        scope.postMessage({ id: req.id, kind: 'prepared-finder', pixels: copy.buffer }, [copy.buffer]);
      } else {
        scope.postMessage({ id: req.id, kind: 'prepared-finder', pixels: null });
      }
      return;
    }

    if (req.kind === 'update-priors') {
      hints = { person: req.person, sky: req.sky };
      scope.postMessage({ id: req.id, kind: 'inited', hasPaperTone: paperRemoved, hasColor });
      return;
    }

    const photo = activePhoto();
    if (!photo) {
      scope.postMessage({ id: req.id, kind: 'failed', reason: 'Photo is not ready.' });
      return;
    }

    if (req.kind === 'segment') {
      const segPhoto = workFinder ?? photo;
      let wantsMore = req.wantsMore;
      let seg = segmentClickedThing(segPhoto, req.point, {
        ...hints,
        found: req.found,
        wantsMore: wantsMore && !req.baseCover,
        isAdded: req.combine !== 'replace',
      });
      if (req.combine === 'replace' && wantsMore && req.baseCover) {
        // Click inside the active cover expands it unless the clicked thing is a distinct smaller object inside the same
        // connected piece (not merely one Shift-added disjoint piece of a composite cover like Water or Skin).
        const localBase = connectedCoverAt(req.baseCover, req.point) ?? req.baseCover;
        const overlap = seg ? Math.max(coverIoU(seg.cover, req.baseCover), coverIoU(seg.cover, localBase)) : 1;
        if (seg && seg.isSure && overlap < 1 / 3) {
          wantsMore = false;
        } else {
          seg = segmentClickedThing(segPhoto, req.point, { ...hints, found: req.found, wantsMore: true, isAdded: false });
        }
      }
      if (!seg) {
        scope.postMessage({
          id: req.id, kind: 'segmented', matchedExistingId: null, isSure: false, cover: null, expanded: false,
          guess: 'wool', suggestions: ['wool', 'wood', 'leaves', 'denim'], swatchIndex: 0, previews: [],
        });
        return;
      }
      if (req.combine === 'replace' && !wantsMore) {
        for (const existing of req.existingCovers) {
          if (coverIoU(seg.cover, existing.cover) >= 0.72) {
            scope.postMessage({
              id: req.id, kind: 'segmented', matchedExistingId: existing.id, isSure: true, cover: null, expanded: false,
              guess: seg.guess, suggestions: seg.suggestions, swatchIndex: seg.swatchIndex, previews: [],
            });
            return;
          }
        }
      }
      const cover = req.baseCover && (req.combine !== 'replace' || wantsMore)
        ? combineCovers(req.baseCover, seg.cover, req.combine === 'subtract' ? 'subtract' : 'add')
        : seg.cover;
      const previewMaterial = req.combine !== 'replace' || wantsMore ? (req.material ?? seg.guess) : seg.guess;
      const previews = cover ? renderThingPreviews(workNeutral ?? photo, cover, previewMaterial) : [];
      const transfers: Transferable[] = [];
      if (cover) transfers.push(cover.data.buffer as ArrayBuffer);
      for (const tile of previews) transfers.push(tile.data.buffer as ArrayBuffer);
      scope.postMessage({
        id: req.id, kind: 'segmented', matchedExistingId: null, isSure: seg.isSure, cover, expanded: wantsMore,
        guess: seg.guess, suggestions: seg.suggestions, swatchIndex: seg.swatchIndex, previews,
      }, transfers);
      return;
    }

    if (req.kind === 'previews') {
      const previews = renderThingPreviews(workNeutral ?? photo, req.cover, req.material);
      scope.postMessage(
        { id: req.id, kind: 'previews', previews },
        previews.map((tile) => tile.data.buffer as ArrayBuffer),
      );
      return;
    }

    if (req.kind === 'render-thing') {
      const patch = renderNaturalTintPatch(workNeutral ?? photo, coverUnder(workNeutral ?? photo, req.cover, req.above), {
        color: hexToLinearRgb(req.hex),
        natural: req.material,
        amount: 1,
        scale: Math.max(1, Math.max(photo.width, photo.height) / 1024),
        softEdges: false,
        bounceLight: true,
        specularRollOff: true,
      });
      scope.postMessage(
        { id: req.id, kind: 'rendered-thing', patch },
        patch ? [patch.data.buffer as ArrayBuffer] : [],
      );
      return;
    }

    if (req.kind === 'render-rest') {
      const base = workNeutral ?? photo;
      const covered = buildCoveredMap(base, req.things.map(({ cover, strength }) => ({ cover, strength })));
      const tone = quietRestTone(
        req.things.map(({ cover, hex, strength }) => ({
          color: hexToLinearRgb(hex),
          weight: cover.rect.w * cover.rect.h * strength,
        })),
        req.mood,
      );
      const patch = renderRestOfPhotoPatch(base, covered, tone, 1);
      scope.postMessage(
        { id: req.id, kind: 'rendered-rest', patch },
        patch ? [patch.data.buffer as ArrayBuffer] : [],
      );
      return;
    }

    if (req.kind === 'render-full') {
      const fullRaw: HandPhoto = { width: req.fullWidth, height: req.fullHeight, data: new Uint8ClampedArray(req.fullPixels) };
      // As in the preview: a color is laid over the light alone, whatever colors the photo has.
      const fullBase = inspectOldPaperTone(fullRaw).neutral;
      const visibleThings = req.things.filter((t) => t.visible && t.strength > 0.005);
      const totalSteps = visibleThings.length + (req.restEnabled && req.restStrength > 0.005 ? 1 : 0);
      let done = 0;

      const fullScale = Math.max(1, Math.max(req.fullWidth, req.fullHeight) / 1024);
      const scaledCovers: { readonly id: string; readonly cover: HandCover; readonly hex: string; readonly strength: number }[] = [];
      const thingPatches: { readonly id: string; readonly patch: HandPatch | null }[] = [];
      const transfers: Transferable[] = [];

      for (const [index, thing] of visibleThings.entries()) {
        // The things come lowest first.
        const laid = coverUnder(workNeutral ?? photo, thing.cover, visibleThings.slice(index + 1).map(({ cover }) => cover));
        const fullCover = scaleCoverToPhoto(laid, photo.width, photo.height, fullBase);
        scaledCovers.push({ id: thing.id, cover: fullCover, hex: thing.hex, strength: thing.strength });
        const patch = renderNaturalTintPatch(fullBase, fullCover, {
          color: hexToLinearRgb(thing.hex),
          natural: thing.material,
          amount: 1,
          scale: fullScale,
          softEdges: false,
          bounceLight: true,
          specularRollOff: true,
        });
        thingPatches.push({ id: thing.id, patch });
        if (patch) transfers.push(patch.data.buffer as ArrayBuffer);
        done += 1;
        scope.postMessage({ id: req.id, kind: 'progress', share: done / Math.max(1, totalSteps) });
      }

      let restPatch: HandPatch | null = null;
      if (req.restEnabled && req.restStrength > 0.005 && scaledCovers.length > 0) {
        const covered = buildCoveredMap(fullBase, scaledCovers);
        const tone = quietRestTone(
          scaledCovers.map(({ cover, hex, strength }) => ({
            color: hexToLinearRgb(hex),
            weight: cover.rect.w * cover.rect.h * strength,
          })),
          req.restMood,
        );
        restPatch = renderRestOfPhotoPatch(fullBase, covered, tone, 1);
        if (restPatch) transfers.push(restPatch.data.buffer as ArrayBuffer);
        done += 1;
        scope.postMessage({ id: req.id, kind: 'progress', share: done / Math.max(1, totalSteps) });
      }

      scope.postMessage({ id: req.id, kind: 'rendered-full', thingPatches, restPatch }, transfers);
    }
  } catch {
    scope.postMessage({ id: req.id, kind: 'failed', reason: 'Coloring step failed.' });
  }
};
