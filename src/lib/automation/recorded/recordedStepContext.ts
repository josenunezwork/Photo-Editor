/**
 * On-device context for one recorded step (draft ADR rec-automate, decision 3).
 *
 * Built from the step's before-document, its active selection and the role
 * atlas of the photo. Everything is reduced to canvas fractions, counts and
 * flags: no pixels, no layer names (layers become `L1..Ln`), no file names.
 *
 * Producers read here, and only these (none is provider-forbidden):
 * - the document's own layer stack and selection (`@/model/Document`, `@/model/Selection`);
 * - the role atlas from `buildCataloguePartAtlas` (`catalogueLayerRunner.ts`), which is the Tier-0
 *   classical scene model (`buildTier0SceneModel`) plus set-learned brand marks, capability masks and
 *   explicit person masks; role names come from `partToSymbolicRole` (`roleProgram.ts`).
 * Never `PhotoStatistics` (`creativePartner/photoStatistics.ts`, ADR 0103: "never provider input").
 */

import { countSubjectComponents, partToSymbolicRole } from '@/lib/automation/generalImage/roleProgram';
import type { PartAtlas, PartId } from '@/lib/automation/generalImage/layerProgramTypes';
import type { RecordedRoleNameV1 } from './recordedAutomationTypes';

export const RECORDED_STEP_CONTEXT_LIMITS = Object.freeze({
  maxLayers: 12,
  /** IoU is measured on at most this many samples per side. */
  iouGrid: 128,
});

/** A box as fractions of the canvas, edges in [0, 1]. */
export interface RecordedCanvasBoxV1 {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export interface RecordedLayerSummaryV1 {
  /** `L1` is the bottom layer. The layer's name never leaves this module. */
  readonly handle: string;
  readonly type: string;
  readonly visible: boolean;
  readonly opacity: number;
  readonly blend: string;
  readonly bbox: RecordedCanvasBoxV1;
}

export interface RecordedRoleSummaryV1 {
  readonly role: RecordedRoleNameV1;
  /** Separate atlas parts that carry this role (two products → 2). */
  readonly instances: number;
  readonly bbox: RecordedCanvasBoxV1;
  /** Fraction of the canvas the role covers. */
  readonly area: number;
  /** 1 when every part of the role is reliable in the atlas, 0.5 otherwise. */
  readonly confidence: number;
}

export interface RecordedSelectionSummaryV1 {
  readonly bbox: RecordedCanvasBoxV1;
  readonly area: number;
  /** IoU of the selection with each role present (the union of its parts). */
  readonly iou: Readonly<Partial<Record<RecordedRoleNameV1, number>>>;
  /** IoU of the selection with everything except each role. */
  readonly inverseIou: Readonly<Partial<Record<RecordedRoleNameV1, number>>>;
  /** Best IoU of the selection with one single part of each role. */
  readonly instanceIou: Readonly<Partial<Record<RecordedRoleNameV1, number>>>;
}

export type RecordedBrandCornerV1 = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface RecordedStepContextV1 {
  readonly size: Readonly<{ width: number; height: number }>;
  readonly layers: readonly RecordedLayerSummaryV1[];
  /** Layers beyond the first 12 (counted, not described). */
  readonly moreLayers: number;
  readonly selection: RecordedSelectionSummaryV1 | null;
  readonly roles: readonly RecordedRoleSummaryV1[];
  /** From the atlas backdrop part: present and reliable, present but unreliable, or absent. */
  readonly backdrop: 'separable' | 'uncertain' | 'none';
  readonly person: boolean;
  readonly brandMarkCorners: readonly RecordedBrandCornerV1[];
}

/** Only the document fields the context reads. */
export interface RecordedContextDocumentV1 {
  readonly width: number;
  readonly height: number;
  readonly layers: readonly Readonly<{
    type: string;
    visible: boolean;
    opacity: number;
    blendMode: string;
    offset: Readonly<{ x: number; y: number }>;
    size: Readonly<{ width: number; height: number }>;
  }>[];
}

/** Only the selection fields the context reads (`@/model/Selection`). */
export interface RecordedContextSelectionV1 {
  readonly width: number;
  readonly height: number;
  readonly data: ArrayLike<number>;
}

const round3 = (value: number): number => Math.round(value * 1000) / 1000 + 0;
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

function box(x0: number, y0: number, x1: number, y1: number): RecordedCanvasBoxV1 {
  return { x0: round3(clamp01(x0)), y0: round3(clamp01(y0)), x1: round3(clamp01(x1)), y1: round3(clamp01(y1)) };
}

/** A sampled 0/1 grid of a mask, `grid × grid` cells over the canvas. */
type Sampled = Uint8Array;

function sampleMask(values: ArrayLike<number>, width: number, height: number, threshold: number, grid: number): Sampled {
  const out = new Uint8Array(grid * grid);
  if (width <= 0 || height <= 0 || values.length < width * height) return out;
  for (let gy = 0; gy < grid; gy++) {
    const y = Math.min(height - 1, Math.floor(((gy + 0.5) / grid) * height));
    for (let gx = 0; gx < grid; gx++) {
      const x = Math.min(width - 1, Math.floor(((gx + 0.5) / grid) * width));
      out[gy * grid + gx] = (values[y * width + x] ?? 0) > threshold ? 1 : 0;
    }
  }
  return out;
}

function sampledBox(mask: Sampled, grid: number): RecordedCanvasBoxV1 | null {
  let x0 = grid, y0 = grid, x1 = -1, y1 = -1;
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      if (!mask[y * grid + x]) continue;
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : box(x0 / grid, y0 / grid, (x1 + 1) / grid, (y1 + 1) / grid);
}

function count(mask: Sampled): number {
  let total = 0;
  for (const value of mask) total += value;
  return total;
}

function iou(a: Sampled, b: Sampled, invertB = false): number {
  let inter = 0, union = 0;
  for (let i = 0; i < a.length; i++) {
    const bi = invertB ? 1 - b[i]! : b[i]!;
    if (a[i] && bi) inter++;
    if (a[i] || bi) union++;
  }
  return union === 0 ? 0 : round3(inter / union);
}

function union(masks: readonly Sampled[], size: number): Sampled {
  const out = new Uint8Array(size);
  for (const mask of masks) for (let i = 0; i < size; i++) if (mask[i]) out[i] = 1;
  return out;
}

function cornerOf(bbox: RecordedCanvasBoxV1): RecordedBrandCornerV1 {
  const cx = (bbox.x0 + bbox.x1) / 2, cy = (bbox.y0 + bbox.y1) / 2;
  return (cy < 0.5 ? 'top-' : 'bottom-') + (cx < 0.5 ? 'left' : 'right') as RecordedBrandCornerV1;
}

interface RolePart {
  readonly id: PartId;
  readonly role: RecordedRoleNameV1;
  readonly mask: Sampled;
  readonly reliable: boolean;
}

function readRoleParts(atlas: PartAtlas, grid: number): RolePart[] {
  const parts: RolePart[] = [];
  const { width, height } = atlas.workingSize;
  for (const id of atlas.listParts()) {
    const meta = atlas.getPartMeta?.({ part: id }) ?? null;
    const role = partToSymbolicRole(id, meta?.kind);
    if (!role) continue;
    const raw = atlas.getMask({ part: id }, 'working');
    if (!raw) continue;
    const mask = sampleMask(raw, width, height, 127, grid);
    if (count(mask) === 0) continue;
    parts.push({ id, role, mask, reliable: atlas.isReliable({ part: id }) });
  }
  return parts;
}

/**
 * The structured context of one step. `selection` is the before-document's
 * active selection (or null); `atlas` is the role atlas of the same photo.
 */
export function buildRecordedStepContextV1(
  document: RecordedContextDocumentV1,
  selection: RecordedContextSelectionV1 | null,
  atlas: PartAtlas | null,
): RecordedStepContextV1 {
  const grid = RECORDED_STEP_CONTEXT_LIMITS.iouGrid;
  const cells = grid * grid;
  const { width, height } = document;
  const layers = document.layers.slice(0, RECORDED_STEP_CONTEXT_LIMITS.maxLayers).map((layer, index): RecordedLayerSummaryV1 => ({
    handle: 'L' + (index + 1).toString(),
    type: layer.type,
    visible: layer.visible,
    opacity: round3(layer.opacity),
    blend: layer.blendMode,
    bbox: width > 0 && height > 0
      ? box(layer.offset.x / width, layer.offset.y / height, (layer.offset.x + layer.size.width) / width, (layer.offset.y + layer.size.height) / height)
      : box(0, 0, 0, 0),
  }));

  const parts = atlas ? readRoleParts(atlas, grid) : [];
  const byRole = new Map<RecordedRoleNameV1, RolePart[]>();
  for (const part of parts) byRole.set(part.role, [...(byRole.get(part.role) ?? []), part]);
  const roleMasks = new Map<RecordedRoleNameV1, Sampled>();
  const roles: RecordedRoleSummaryV1[] = [];
  for (const [role, list] of [...byRole.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const mask = union(list.map((part) => part.mask), cells);
    const bbox = sampledBox(mask, grid);
    if (!bbox) continue;
    roleMasks.set(role, mask);
    roles.push({
      role,
      // One subject part can still hold several separate products; count them, tolerant of holes, gaps and specks.
      instances: role === 'subject' && list.length === 1 ? Math.max(1, countSubjectComponents(list[0]!.mask, grid, grid, 0)) : list.length,
      bbox,
      area: round3(count(mask) / cells),
      confidence: list.every((part) => part.reliable) ? 1 : 0.5,
    });
  }

  let selectionSummary = null as RecordedSelectionSummaryV1 | null;
  if (selection) {
    const mask = sampleMask(selection.data, selection.width, selection.height, 0.5, grid);
    const bbox = sampledBox(mask, grid);
    if (bbox) {
      const iouByRole: Partial<Record<RecordedRoleNameV1, number>> = {};
      const inverseByRole: Partial<Record<RecordedRoleNameV1, number>> = {};
      const instanceByRole: Partial<Record<RecordedRoleNameV1, number>> = {};
      for (const [role, roleMask] of roleMasks) {
        iouByRole[role] = iou(mask, roleMask);
        inverseByRole[role] = iou(mask, roleMask, true);
        instanceByRole[role] = Math.max(...(byRole.get(role) ?? []).map((part) => iou(mask, part.mask)));
      }
      selectionSummary = { bbox, area: round3(count(mask) / cells), iou: iouByRole, inverseIou: inverseByRole, instanceIou: instanceByRole };
    }
  }

  const backdropParts = byRole.get('backdrop') ?? [];
  const brandMarkCorners = [...new Set(parts
    .filter((part) => part.role === 'corner-marks' || part.role === 'learned-brand-marks')
    .map((part) => sampledBox(part.mask, grid))
    .filter((bbox): bbox is RecordedCanvasBoxV1 => bbox !== null)
    .map(cornerOf))].sort();

  return {
    size: { width, height },
    layers,
    moreLayers: Math.max(0, document.layers.length - layers.length),
    selection: selectionSummary,
    roles,
    backdrop: backdropParts.length === 0 ? 'none' : backdropParts.every((part) => part.reliable) ? 'separable' : 'uncertain',
    person: byRole.has('person'),
    brandMarkCorners,
  };
}

/** The summary of one role on this photo, or null when the atlas has none. */
export function recordedRoleSummaryV1(context: RecordedStepContextV1, role: RecordedRoleNameV1): RecordedRoleSummaryV1 | null {
  return context.roles.find((entry) => entry.role === role) ?? null;
}
