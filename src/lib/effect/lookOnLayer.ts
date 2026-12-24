import { instantiateOpPresetNodes, opPresetInstanceKey, type LookPhotoAdaptation, type OpPreset } from '@/engine/ops/presets';
import { addAdjustments, type AdjustmentsAdded } from '@/model/AdjustmentArea';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { updateLayer, type Document } from '@/model/Document';

/** A Look a person put on a layer. */
export interface LookOnLayer {
  readonly preset: OpPreset;
  readonly strength: number;
  /** The photo as measured without a Look, so the next Look fits the photo and not the Look before it. */
  readonly photo: LookPhotoAdaptation | null;
  readonly nodes: readonly AdjustmentNode[];
}

/** By what its first effect holds. Nothing in a document names the Look an effect came from; `recogniseLook` finds it again in a reopened one. */
const looksPutOn = new Map<string, LookOnLayer>();

/** Everything but the eye and the strength, so a Look hidden with the whole stack, or weakened as a whole, is still that Look. */
const contents = (node: AdjustmentNode): string => JSON.stringify({ ...node, enabled: true, opacity: 1 });
const opacityOf = (node: AdjustmentNode | undefined): number => node?.opacity ?? 1;

export function rememberLook(look: LookOnLayer): void {
  if (look.nodes[0]) looksPutOn.set(contents(look.nodes[0]), look);
}

/** The Look on a layer; null once any of its effects was changed, removed or reordered by hand: that is the person's own work. */
export function lookOnLayer(effects: readonly AdjustmentNode[]): LookOnLayer | null {
  if (looksPutOn.size === 0) return null;
  const held = effects.map(contents);
  for (const first of held) {
    const look = looksPutOn.get(first);
    if (!look) continue;
    const places = look.nodes.map((node) => held.indexOf(contents(node)));
    if (places.some((place, index) => place <= (places[index - 1] ?? -1))) continue;
    const nodes = places.map((place) => effects[place]!);
    const share = opacityOf(nodes[0]) / opacityOf(look.nodes[0]);
    if (nodes.every((node, index) => Math.abs(opacityOf(node) - opacityOf(look.nodes[index]) * share) < 1e-5)
      && (nodes.every((node) => !node.enabled) || nodes.every((node, index) => node.enabled === look.nodes[index]!.enabled))) {
      return { ...look, nodes: nodes.map((node, index) => ({ ...node, enabled: look.nodes[index]!.enabled })), strength: Math.round(look.strength * share * 1e4) / 1e4 };
    }
  }
  return null;
}

/** The effects `preset` brings to the layer. The Look already on it keeps its own, only stronger or weaker. */
export function lookNodes(document: Document, layerId: string, preset: OpPreset, photo: LookPhotoAdaptation | null, strength: number): AdjustmentNode[] {
  const on = lookOnLayer(document.layers.find(({ id }) => id === layerId)?.effects ?? []);
  return on?.preset.id === preset.id
    ? on.nodes.map((node) => ({ ...node, opacity: Math.min(1, Math.round(opacityOf(node) * strength / on.strength * 1e6) / 1e6) }))
    : instantiateOpPresetNodes(preset, opPresetInstanceKey(document.id, document.revision, layerId, preset.id), on?.photo ?? photo, strength);
}

/** Puts `nodes` where the layer's Look is, or on top when it has none; no nodes takes the Look off. Nothing else moves. */
export function replaceLook(document: Document, layerId: string, nodes: readonly AdjustmentNode[]): AdjustmentsAdded {
  const effects = document.layers.find(({ id }) => id === layerId)?.effects ?? [];
  const on = lookOnLayer(effects)?.nodes;
  if (!on) return addAdjustments(document, layerId, nodes);
  const isLooks = ({ id }: AdjustmentNode) => on.some((node) => node.id === id);
  const at = effects.findIndex(isLooks);
  const own = effects.filter((node) => !isLooks(node));
  const withEffects = (next: AdjustmentNode[]) => updateLayer(document, layerId, (layer) => ({ ...layer, effects: next }));
  let placed = nodes;
  if (!nodes.some(isLooks)) {
    const added = addAdjustments(withEffects(own), layerId, nodes);
    if (!added.ok) return added;
    // With nothing selected now, the new Look covers what the one before it covered.
    const area = on[0]?.area;
    placed = area ? added.nodes.map((node) => ({ area, ...node })) : added.nodes;
  }
  return { ok: true, document: withEffects([...own.slice(0, at), ...placed, ...own.slice(at)]), nodes: placed };
}
