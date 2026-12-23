import type { Homography } from '@/lib/homography';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { SavedSelection } from '@/model/SavedSelection';

// Kept apart from AdjustmentArea.ts, with type imports only: workers size open documents and must not load the editor.

/**
 * The part of the picture one adjustment changes. A node without an area changes its whole layer.
 *
 * The node carries only this small reference, so a document can still be cloned and written as JSON cheaply. The
 * coverage bytes are an immutable {@link AdjustmentAreaRecord}, shared by every node made under one selection.
 */
export interface AdjustmentArea {
  readonly id: string;
  /**
   * From the unit square over the effect's own pixels (top-left origin) to the record's pixels. The unit square makes
   * it independent of the pixel count, so Image Size and reduced previews leave it alone. Only an operation that moves
   * pixels inside the layer has to rewrite it, with `remapAdjustmentAreas` or `rebaseAdjustmentAreas`.
   */
  readonly map: Homography;
}

/** Bounds-cropped 8-bit coverage in the saved-selection format. Never mutated once it has an id. */
export type AdjustmentAreaRecord = SavedSelection;

/**
 * A record lives exactly as long as something can still show it: `held` keeps it while any area object that uses it is
 * reachable (the live document, an undo step, an open tab), and `known` lets a cloned area object find it by id.
 */
const known = new Map<string, WeakRef<AdjustmentAreaRecord>>();
const held = new WeakMap<AdjustmentArea, AdjustmentAreaRecord>();
const collected = new FinalizationRegistry<string>((id) => {
  if (!known.get(id)?.deref()) known.delete(id);
});

export function rememberAdjustmentArea(record: AdjustmentAreaRecord): AdjustmentAreaRecord {
  known.set(record.id, new WeakRef(record));
  collected.register(record, record.id);
  return record;
}

/** The record behind an area, or null when it is lost. A lost area must switch its adjustment off, never widen it. */
export function resolveAdjustmentArea(area: AdjustmentArea): AdjustmentAreaRecord | null {
  const direct = held.get(area);
  if (direct) return direct;
  const record = known.get(area.id)?.deref() ?? null;
  if (record) held.set(area, record);
  return record;
}

export function adjustmentAreaFor(record: AdjustmentAreaRecord, map: Homography): AdjustmentArea {
  const area: AdjustmentArea = Object.freeze({ id: record.id, map });
  held.set(area, record);
  return area;
}

/** The record still in memory under this id. */
export function knownAdjustmentArea(id: string): AdjustmentAreaRecord | null {
  return known.get(id)?.deref() ?? null;
}

function areaNodes(layers: readonly Layer[]): AdjustmentNode[] {
  return layers.flatMap((layer) => layer.effects.filter((node) => node.area));
}

/** Every distinct record a document's adjustments use. Resolving also re-attaches records to cloned area objects. */
export function documentAdjustmentAreaRecords(document: Pick<Document, 'layers'> | null | undefined): AdjustmentAreaRecord[] {
  const records = new Map<string, AdjustmentAreaRecord>();
  for (const node of document ? areaNodes(document.layers) : []) {
    const record = resolveAdjustmentArea(node.area!);
    if (record) records.set(record.id, record);
  }
  return [...records.values()];
}

export function adjustmentAreaBytesTotal(records: readonly AdjustmentAreaRecord[] | undefined): number {
  return (records ?? []).reduce((total, record) => total + record.data.byteLength, 0);
}
