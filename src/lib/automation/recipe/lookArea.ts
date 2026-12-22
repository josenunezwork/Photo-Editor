/**
 * The one answer to "which part of the photo does this look change?", for the recorder and the agent check. A look
 * lasts through its layer's mask, not through what is selected while it is tuned, so only the layer is read here.
 */
import { layerMaskInEffect } from '@/lib/layer/maskProperties';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { Command } from '@/state/history';
import { commandWroteMask, maskOriginOf } from '@/state/maskOrigins';

export type LookAreaV1 =
  | Readonly<{ kind: 'whole-photo' }>
  /** Exactly the area its mask was made from: `before.selection` of `entries[entryIndex]` when `fromSelection`. */
  | Readonly<{ kind: 'area'; entryIndex: number; before: Document; fromSelection: boolean }>
  /** `mask`: some other area, which nothing here can name. `not-shown`: no area, the look is hidden or gone. */
  | Readonly<{ kind: 'inexact'; why: 'mask' | 'not-shown' }>;

const OTHER_AREA: LookAreaV1 = Object.freeze({ kind: 'inexact', why: 'mask' });
const NOT_SHOWN: LookAreaV1 = Object.freeze({ kind: 'inexact', why: 'not-shown' });

/** Adjustment and group masks lie on the canvas; any other layer carries its mask along when it is moved or reshaped. */
function maskStayedPut(layer: Layer, before: Document): boolean {
  if (layer.type === 'adjustment' || layer.type === 'group') return true;
  const was = before.layers.find((each) => each.id === layer.id);
  const place = ({ offset, size, rotation, quad }: Layer) => JSON.stringify([offset.x, offset.y, size, rotation, quad ?? null]);
  return was !== undefined && place(was) === place(layer);
}

/** `entries` is the applied History that led to `document`; `nodeId` names one look on the layer. */
export function lookAreaV1(document: Document, layerId: string, entries: readonly Command[], nodeId?: string): LookAreaV1 {
  const byId = new Map(document.layers.map((layer) => [layer.id, layer]));
  const layer = byId.get(layerId);
  if (!layer) return NOT_SHOWN;
  const groups: Layer[] = [];
  for (let group = layer.parentId ? byId.get(layer.parentId) : undefined; group && !groups.includes(group);
    group = group.parentId ? byId.get(group.parentId) : undefined) groups.push(group);
  if ([layer, ...groups].some((each) => !each.visible || each.opacity <= 0)) return NOT_SHOWN;
  if (nodeId !== undefined && !layer.effects.some((effect) => effect.id === nodeId && effect.enabled)) return NOT_SHOWN;

  if ([layer, ...groups].some((each) => each.clipToBelow) || groups.some(layerMaskInEffect)
    || (layer.type === 'adjustment' && layer.adjustmentScope !== 'backdrop')) return OTHER_AREA;
  if (!layerMaskInEffect(layer)) return { kind: 'whole-photo' };
  const { inverted, density, feather, offset } = layer.maskProperties ?? {};
  if (inverted || (density ?? 1) !== 1 || feather || offset?.x || offset?.y) return OTHER_AREA;

  for (let entryIndex = entries.length - 1; entryIndex >= 0; entryIndex -= 1) {
    const entry = entries[entryIndex]!;
    const origin = maskOriginOf(entry);
    if (origin?.layerId === layerId) {
      const { before, fromSelection } = origin;
      return before.width === document.width && before.height === document.height && maskStayedPut(layer, before)
        ? { kind: 'area', entryIndex, before, fromSelection } : OTHER_AREA;
    }
    if (commandWroteMask(entry, layerId)) return OTHER_AREA;
  }
  return OTHER_AREA;
}
