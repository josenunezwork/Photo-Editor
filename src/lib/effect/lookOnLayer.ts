import { instantiateOpPresetNodes, opPresetInstanceKey, type LookPhotoAdaptation, type OpPreset } from '@/engine/ops/presets';
import { addAdjustments, type AdjustmentsAdded } from '@/model/AdjustmentArea';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { updateLayer, type Document } from '@/model/Document';

/** A Look the Looks grid put on a layer, as it left it. */
export interface LookOnLayer {
  readonly preset: OpPreset;
  readonly strength: number;
  /** The photo as measured without a Look, so the next Look fits the photo and not the Look before it. */
  readonly photo: LookPhotoAdaptation | null;
  readonly nodes: readonly AdjustmentNode[];
}

/**
 * By what its first effect holds. Nothing in a document names the Look an effect came from, so this lasts as long as the
 * page: in a reopened project a Look's effects are ordinary adjustments, and a new Look goes on top of them.
 */
const looksPutOn = new Map<string, LookOnLayer>();

/** Everything but the eye, so a Look hidden with the whole stack is still that Look. */
const contents = (node: AdjustmentNode): string => JSON.stringify({ ...node, enabled: true });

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
    const nodes = places.map((place) => effects[place]);
    if (places.every((place, index) => place > (places[index - 1] ?? -1))
      && (nodes.every((node) => !node?.enabled) || nodes.every((node, index) => node?.enabled === look.nodes[index]?.enabled))) return look;
  }
  return null;
}

/** The effects `preset` brings to the layer. The Look already on it keeps its own, only stronger or weaker. */
export function lookNodes(document: Document, layerId: string, preset: OpPreset, photo: LookPhotoAdaptation | null, strength: number): AdjustmentNode[] {
  const on = lookOnLayer(document.layers.find(({ id }) => id === layerId)?.effects ?? []);
  return on?.preset.id === preset.id
    ? on.nodes.map((node) => ({ ...node, opacity: Math.min(1, Math.round((node.opacity ?? 1) * strength / on.strength * 1e6) / 1e6) }))
    : instantiateOpPresetNodes(preset, opPresetInstanceKey(document.id, document.revision, layerId, preset.id), on?.photo ?? photo, strength);
}

/** Puts `nodes` where the layer's Look is, or on top when it has none; no nodes takes the Look off. Nothing else moves. */
export function replaceLook(document: Document, layerId: string, nodes: readonly AdjustmentNode[]): AdjustmentsAdded {
  const effects = document.layers.find(({ id }) => id === layerId)?.effects ?? [];
  const on = lookOnLayer(effects);
  if (!on) return addAdjustments(document, layerId, nodes);
  const worn = new Set(on.nodes.map(({ id }) => id));
  const own = effects.filter(({ id }) => !worn.has(id));
  const at = effects.findIndex(({ id }) => worn.has(id));
  let placed = nodes;
  if (nodes[0] && !worn.has(nodes[0].id)) {
    const added = addAdjustments(updateLayer(document, layerId, (layer) => ({ ...layer, effects: own })), layerId, nodes);
    if (!added.ok) return added;
    // With nothing selected now, the new Look covers what the one before it covered.
    const area = on.nodes[0]?.area;
    placed = area ? added.nodes.map((node) => (node.area ? node : { ...node, area })) : added.nodes;
  }
  return {
    ok: true,
    document: updateLayer(document, layerId, (layer) => ({ ...layer, effects: [...own.slice(0, at), ...placed, ...own.slice(at)] })),
    nodes: placed,
  };
}
