import type { RegionRect } from './compositeDirtyRegion';
import type { AgentDocumentGeometryResourcePlanEntry } from './agentDocumentGeometryResources';
import type { DocumentGeometryResourceWork } from './documentGeometryResources';
import type { Texture } from './gl/texture';

/**
 * The box of the visible pixels in a texture, where somebody knows it. Measuring one holds the page until the graphics card
 * has done everything asked for before, and right after a photo was turned that is a lot; but a turn only moves the box.
 */
const boxes = new WeakMap<Texture, { readonly generation: number; readonly box: RegionRect }>();

export function noteTextureBox(texture: Texture, box: RegionRect | null): void {
  if (box) boxes.set(texture, { generation: texture.storageMutationGeneration, box });
  else boxes.delete(texture);
}

/** Undefined when nobody knows it, or the pixels changed since. */
export function textureBox(texture: Texture): RegionRect | undefined {
  const known = boxes.get(texture);
  return known?.generation === texture.storageMutationGeneration ? known.box : undefined;
}

type Size = Pick<AgentDocumentGeometryResourcePlanEntry, 'width' | 'height'>;

/** Where a turn or a mirror puts the box, in rows from the top; null for a change that also makes new pixels or cuts some off. */
export function movedBox(operation: DocumentGeometryResourceWork['operation'], before: Size, { x, y, w, h }: RegionRect): RegionRect | null {
  switch (operation.kind) {
    case 'flip-horizontal': return { x: before.width - x - w, y, w, h };
    case 'flip-vertical': return { x, y: before.height - y - h, w, h };
    case 'rotate-180': return { x: before.width - x - w, y: before.height - y - h, w, h };
    case 'rotate-90-cw': return { x: before.height - y - h, y: x, w: h, h: w };
    case 'rotate-90-ccw': return { x: y, y: before.width - x - w, w: h, h: w };
    default: return null;
  }
}

/** Call once `to` has all its pixels. */
export function carryTextureBox(operation: DocumentGeometryResourceWork['operation'], before: Size, from: Texture, to: Texture): void {
  const box = textureBox(from);
  if (box) noteTextureBox(to, movedBox(operation, before, box));
}
