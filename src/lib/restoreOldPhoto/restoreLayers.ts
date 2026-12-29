import { createNewAdjustmentNode, defaultLevelsChannel, defaultLevelsMap } from '@/engine/ops/registry';
import { applyHomography, homographyFromRect, homographyFromUnitSquare, invertHomography, type QuadCorners } from '@/lib/homography';
import { adjustmentAreaFor, rememberAdjustmentArea } from '@/model/adjustmentAreaRecords';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createAdjustmentLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { createSavedSelection } from '@/model/SavedSelection';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import { RESTORE_FAULTS } from '@/lib/repairChoices';
import { REPAIR_LAYER_NAMES } from '@/lib/layer/repairLayerNames';
import type { Point } from '@/model/types';

import type { Rect } from './patches';
import { RESTORE_NAMES, type OldPhoto, type RestoreFaultId, type Stain } from './restoreTypes';

/** Sepia of this strength warms a gray photo as a toned print looks. */
const WARM = 0.48;

export type PixelRepairId = 'angle' | 'dust' | 'lines' | 'faintLines' | 'torn' | 'stains';
/** A repair of pixels: where its picture lies on the page, and how many pixels it has. */
export interface RepairPicture extends Rect { readonly columns: number; readonly rows: number }

export interface RestoreLayer { readonly id: RestoreFaultId; readonly layer: Layer }

export interface RestorePlace {
  /** The document over which the photo lies: its own, or the small one of the window. */
  readonly width: number;
  readonly height: number;
  readonly parentId: string | null;
  /** Whether a print at an angle is laid straight. */
  readonly isStraight: boolean;
}

const fromCorners = (corners: readonly (Point | null)[]) => (corners.every(Boolean) ? homographyFromUnitSquare(corners as unknown as QuadCorners) : null);
const cornersOf = ({ x, y, width, height }: Rect): QuadCorners => [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }];

/** The part of the photo that is kept: all of it or, with a print laid straight, as much as the print takes, round its middle. */
export function keptFrame({ photo, page, corners }: Pick<OldPhoto, 'photo' | 'page' | 'corners'>, isStraight: boolean): Rect {
  if (!corners || !isStraight) return { x: 0, y: 0, width: photo.width, height: photo.height };
  const from = (all: readonly number[], size: number, room: number): number => Math.round(Math.max(0, Math.min(room - size, (Math.min(...all) + Math.max(...all) - size) / 2)));
  return { x: from(corners.map(({ x }) => x), page.width, photo.width), y: from(corners.map(({ y }) => y), page.height, photo.height), ...page };
}

const levels = (channels: Partial<Record<'value' | 'red' | 'green' | 'blue', readonly [number, number, number]>>): AdjustmentNode => {
  const node = createNewAdjustmentNode('levels'), map = defaultLevelsMap();
  for (const [name, [lowInput, highInput, gamma]] of Object.entries(channels) as [keyof typeof channels, readonly [number, number, number]][]) map[name] = { ...defaultLevelsChannel(), lowInput, highInput, gamma };
  node.params.levels = map;
  return node;
};

const gains = ([rr, gg, bb]: readonly [number, number, number]): AdjustmentNode => {
  const node = createNewAdjustmentNode('channel-mixer');
  Object.assign(node.params, { rr, gg, bb });
  return node;
};

/** What turns the page into pixels of the document, and back. */
function placing(old: OldPhoto, { width, height, isStraight }: RestorePlace) {
  const across = width / old.photo.width, down = height / old.photo.height, frame = keptFrame(old, isStraight);
  const leaning = old.corners && !isStraight ? homographyFromRect(old.page.width, old.page.height, old.corners) : null, back = leaning && invertHomography(leaning);
  const toDocument = (at: Point): Point | null => {
    const on = leaning ? applyHomography(leaning, at) : { x: at.x + frame.x, y: at.y + frame.y };
    return on && { x: on.x * across, y: on.y * down };
  };
  const toPage = (at: Point): Point | null => {
    const on = { x: at.x / across, y: at.y / down };
    return leaning ? back && applyHomography(back, on) : { x: on.x - frame.x, y: on.y - frame.y };
  };
  return { across, down, toDocument, toPage, isLeaning: leaning !== null };
}

/**
 * The repairs as layers, from the lowest to the top one. Each kind of damage has its own, so that switching one off or
 * making it weaker leaves the others as they are.
 */
export function restoreLayers(old: OldPhoto, pictures: Readonly<Partial<Record<PixelRepairId, RepairPicture | null>>>, place: RestorePlace): RestoreLayer[] {
  const { width, height, parentId } = place, { across, down, isLeaning, toDocument, toPage } = placing(old, place);
  const raster = (id: PixelRepairId): Layer | null => {
    const picture = pictures[id];
    if (!picture) return null;
    const corners = cornersOf(picture).map(toDocument);
    if (corners.some((corner) => !corner)) return null;
    const [{ x, y }] = corners as [Point, Point, Point, Point], named = { name: RESTORE_NAMES[id], sourceSize: { w: picture.columns, h: picture.rows }, parentId };
    // On whole pixels: between them every repair would be drawn a little soft.
    if (!isLeaning) return createRasterLayer({ ...named, width: picture.columns, height: picture.rows, offset: { x: Math.round(x), y: Math.round(y) } });
    const layer = createRasterLayer({ ...named, width: picture.width * across, height: picture.height * down, offset: { x, y } });
    return { ...layer, quad: { corners: corners as unknown as QuadCorners } };
  };
  const stain = ({ columns, rows, cover, gains: lift, extra, ...rect }: Stain): AdjustmentNode[] => {
    const map = fromCorners(cornersOf({ x: 0, y: 0, width, height }).map(toPage).map((at) => at && { x: ((at.x - rect.x) / rect.width) * columns, y: ((at.y - rect.y) / rect.height) * rows }));
    if (!map) return [];
    const pass = (mask: Uint8Array, liftGains: readonly [number, number, number]): AdjustmentNode[] => {
      const record = createSavedSelection({ id: `area-${crypto.randomUUID()}`, name: 'Area', selection: createSelectionFromNormalizedMask(columns, rows, Float32Array.from(mask, (value) => value / 255)), maxBytes: Infinity });
      return record ? [{ ...gains(liftGains), area: adjustmentAreaFor(rememberAdjustmentArea(record), map) }] : [];
    };
    return [...pass(cover, lift), ...(extra ? extra.flatMap((part) => pass(part.cover, part.gains)) : [])];
  };
  const effects = (id: RestoreFaultId): AdjustmentNode[] => {
    const { contrast, faded, yellowing, soft } = old;
    if (id === 'stains') return old.stains.flatMap(stain);
    if (id === 'contrast' && contrast) return [levels({ value: [contrast.lowInput, contrast.highInput, contrast.gamma] })];
    if (id === 'faded' && faded) return [levels(faded)];
    if (id === 'yellowing' && yellowing) {
      const node = gains(yellowing.gains);
      if (yellowing.monochrome) Object.assign(node.params, { monochrome: true, rr: yellowing.gains[0], rg: yellowing.gains[1], rb: yellowing.gains[2], gg: 1, bb: 1 });
      return [node];
    }
    if (id === 'soft' && soft) {
      const node = createNewAdjustmentNode('sharpen');
      Object.assign(node.params, { stdDev: Math.max(0.24, Math.min(4, soft.radius * across)), scale: soft.strength });
      return [node];
    }
    if (id === 'toning') {
      const node = createNewAdjustmentNode('sepia');
      node.params.amount = WARM;
      return [node];
    }
    return [];
  };
  return RESTORE_FAULTS.flatMap((id): RestoreLayer[] => {
    if (!old.faults.some((fault) => fault.id === id) || (id === 'angle' && !place.isStraight)) return [];
    if (id === 'angle' || id === 'dust' || id === 'lines' || id === 'faintLines' || id === 'torn') { const layer = raster(id); return layer ? [{ id, layer }] : []; }
    const nodes = effects(id), rims = id === 'stains' ? raster(id) : null;
    return nodes.length ? [...(rims ? [{ id, layer: { ...rims, name: REPAIR_LAYER_NAMES.stainEdges } }] : []), { id, layer: createAdjustmentLayer({ name: RESTORE_NAMES[id], width, height, effects: nodes, parentId }) }] : [];
  });
}
