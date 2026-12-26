import type { ReadbackPixels } from '@/engine/Compositor';
import { prepareSourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { Layer } from '@/model/Layer';
import type { Point } from '@/model/types';
import { findSpotHealSources, spotHealSourceRegionIsOpaque } from '@/tools/paint/spotHeal';
import { microAlignSampledSource } from '@/tools/paint/healMultiSource';
import { findStandingOut, seekSpotUnderBrush, spotUnderBrushWindow, type SpotUnderBrush } from '@/tools/paint/spotUnderBrush';
import { healGeometryHasSourceRoom, type healDabGeometry } from '@/ui/canvas/hooks/gesturePolicies';
import { reduceHealSearch, type HealSourcePlace } from './healTurnedLayer';
import type { PixelRegionRect } from './regionTileHistory';

type HealGeometry = NonNullable<ReturnType<typeof healDabGeometry>>;

/** One Healing dab, sized to the spot it was aimed at. */
export interface HealDabAim {
  readonly geometry: HealGeometry;
  /** What the automatic source search read; `null` for a sampled source or when it could not be read. */
  readonly search: { readonly rect: PixelRegionRect; readonly pixels: ReadbackPixels } | null;
  readonly source: HealSourcePlace | null;
  /** Additional spatially distinct donor places for multi-source composition (automatic mode). */
  readonly extraSources: readonly HealSourcePlace[];
  /** Repair the spot needs at a pixel of `geometry.targetRect`, beyond what the brush covers. */
  spotAt(x: number, y: number): number;
  /** True where a shape the brush only touches lies on a pixel of `geometry.targetRect`. */
  touchesAt(x: number, y: number): boolean;
  /** {@link SpotUnderBrush.calmAt} at a pixel of `geometry.targetRect`. */
  calmAt(x: number, y: number, channel: number): number;
  readonly aimed: boolean;
}

/**
 * Finds the spot under the brush and, for Spot Healing, enlarges the dab to hold
 * it and picks its source. With a sampled source only the first dab of a stroke
 * is enlarged: later ones could take what the stroke has just painted for a spot
 * and carry it further than the person drew.
 *
 * It stops between its parts, so that a large dab need not hold up the page for all of them at once.
 */
export function* aimHealDab(input: {
  readonly geometry: HealGeometry;
  readonly geometryAt: (diameter: number) => HealGeometry | null;
  readonly diameter: number;
  readonly layer: Layer;
  readonly docPoint: Point;
  readonly sampleMerged: boolean;
  /** The space a source is searched in: the document for All layers, else the layer. */
  readonly space: { readonly width: number; readonly height: number };
  readonly firstDab: boolean;
  readonly read: (rect: PixelRegionRect) => ReadbackPixels | null;
}): Generator<void, HealDabAim> {
  const { diameter, docPoint, firstDab, geometryAt, layer, read, sampleMerged, space } = input;
  let { geometry } = input;
  const center = sampleMerged ? docPoint : geometry.targetCenter;
  const radius = geometry.brushRadius;

  const readSearch = (rect: PixelRegionRect) => {
    const pixels = read(rect);
    return pixels && { rect, pixels };
  };
  let search = geometry.kind === 'automatic' ? readSearch(geometry.searchRect) : null;
  yield;
  const reduction = geometry.kind === 'automatic' ? geometry.reduction : 1;
  let spot: SpotUnderBrush | null = null;
  let from: PixelRegionRect | null = search?.rect ?? null;
  /** The dab for a repair of `grown` searched pixels. Whole diameters only: a rectangle's side is one more than the diameter. */
  const sized = (grown: number) => geometryAt(Math.ceil(diameter * grown * reduction / radius));
  let look: Parameters<typeof seekSpotUnderBrush> | null = null;
  if (geometry.kind === 'sampled') {
    const half = Math.ceil(spotUnderBrushWindow(radius)) + 1;
    const x = Math.max(0, Math.floor(center.x) - half);
    const y = Math.max(0, Math.floor(center.y) - half);
    from = { x, y, w: Math.min(space.width, Math.floor(center.x) + half) - x, h: Math.min(space.height, Math.floor(center.y) + half) - y };
    const pixels = from.w > 0 && from.h > 0 ? read(from) : null;
    if (pixels) look = [pixels, { x: center.x - from.x, y: center.y - from.y }, radius, (grown) => firstDab && sized(grown) !== null];
  } else if (search) {
    const { searchTarget } = geometry;
    look = [reduceHealSearch(search.pixels, reduction), searchTarget, radius / reduction,
      (grown) => { const at = sized(grown); return at !== null && healGeometryHasSourceRoom(at); }];
  }
  // The later dabs of a stroke are steered by the person: only what stands out by itself is looked for.
  if (look) spot = firstDab ? yield* seekSpotUnderBrush(...look) : findStandingOut(...look);
  yield;

  const pickSources = (at: HealGeometry, seen: typeof search): HealSourcePlace[] => {
    if (at.kind === 'sampled') {
      // Micro-align user-sampled source (±3 px) on plain layers so weave, grain, and creases lock in phase.
      // With "All layers" (`sampleMerged`), `read` uses document coordinates while `at.targetRect` is in layer space.
      if (!at.documentShift && (!sampleMerged || (Number.isInteger(layer.offset.x) && Number.isInteger(layer.offset.y)))) {
        const pad = 3;
        const sr = at.sourceRect;
        const winRect: PixelRegionRect = { x: sr.x - pad, y: sr.y - pad, w: sr.w + pad * 2, h: sr.h + pad * 2 };
        const tgtRect: PixelRegionRect = sampleMerged
          ? { x: layer.offset.x + at.targetRect.x, y: layer.offset.y + at.targetRect.y, w: at.targetRect.w, h: at.targetRect.h }
          : at.targetRect;
        const inSpace = (r: PixelRegionRect) => r.x >= 0 && r.y >= 0 && r.x + r.w <= space.width && r.y + r.h <= space.height;
        const winPx = inSpace(winRect) && inSpace(tgtRect) ? read(winRect) : null;
        const tgtPx = winPx ? read(tgtRect) : null;
        if (winPx && tgtPx) {
          const shift = microAlignSampledSource(tgtPx, winPx, pad, at.brushRadius, pad);
          if (shift.dx !== 0 || shift.dy !== 0) {
            return [{ rect: { x: sr.x + shift.dx, y: sr.y + shift.dy, w: sr.w, h: sr.h } }];
          }
        }
      }
      return [{ rect: at.sourceRect, documentShift: at.documentShift }];
    }
    if (!seen) return [];
    const { plan, searchTarget, sourceFrom } = at;
    const image = reduceHealSearch(seen.pixels, at.reduction);
    const options = { radius: plan.radius, maxSearchRadius: plan.maxSearchRadius, refine: true, targetPastEdge: true };
    const clear = spot && from ? spot.withoutTouched(image, {
      x: (seen.rect.x - from.x) / reduction, y: (seen.rect.y - from.y) / reduction, scale: at.reduction / reduction,
    }) : image;
    const maxSources = plan.radius > 12 ? 4 : 1;
    let found = findSpotHealSources(clear, searchTarget, options, maxSources);
    if (found.length === 0 && clear !== image) found = findSpotHealSources(image, searchTarget, options, maxSources);
    const places: HealSourcePlace[] = [];
    for (const cand of found) {
      const place = sourceFrom(cand);
      if (place) places.push(place);
    }
    return places;
  };
  let sources: HealSourcePlace[] = [];
  const larger = spot && spot.radius > radius / reduction ? sized(spot.radius) : null;
  if (larger?.kind === 'sampled') {
    const wider = read(larger.sourceRect);
    // A see-through margin around a source that fits the brush must not turn the dab away.
    if (wider && spotHealSourceRegionIsOpaque(wider)) geometry = larger;
    else spot = null;
  }
  if (larger?.kind === 'automatic') {
    const seen = readSearch(larger.searchRect);
    yield;
    sources = pickSources(larger, seen);
    if (sources.length > 0) [geometry, search] = [larger, seen];
    // Nothing that large matches, so the dab stays as the brush painted it.
    else spot = null;
  }
  if (sources.length === 0) sources = pickSources(geometry, search);
  const source = sources[0] ?? null;
  const extraSources = sources.slice(1);

  const { targetRect } = geometry;
  const toDocument = prepareSourceToDocumentPoint(layer);
  const point = { x: 0, y: 0 };
  /** Where a pixel of the target rectangle lies in the image the spot was found in. */
  const place = (x: number, y: number): Point | null => {
    if (!from) return null;
    point.x = targetRect.x + x + 0.5;
    point.y = targetRect.y + y + 0.5;
    if (sampleMerged && !toDocument(point.x, point.y, point)) return null;
    point.x = (point.x - from.x) / reduction;
    point.y = (point.y - from.y) / reduction;
    return point;
  };
  return {
    geometry,
    search,
    source,
    extraSources,
    spotAt: (x, y) => {
      const at = spot && place(x, y);
      return at && spot ? spot.coverageAt(at.x, at.y) : 0;
    },
    touchesAt: (x, y) => {
      const at = spot && place(x, y);
      return at && spot ? spot.touchesAt(at.x, at.y) : false;
    },
    calmAt: (x, y, channel) => {
      const at = spot && place(x, y);
      return at && spot ? spot.calmAt(at.x, at.y, channel) : 0;
    },
    aimed: spot?.aimed ?? false,
  };
}
