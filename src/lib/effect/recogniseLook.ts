import { instantiateOpPresetNodes, type LookPhotoAdaptation, type OpPreset } from '@/engine/ops/presets';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { updateLayer, type Document } from '@/model/Document';

import { lookOnLayer, rememberLook } from './lookOnLayer';

/** All a Look decides but strength. A grain's seed is drawn anew at every use and is nobody's choice. */
const written = ({ params: { seed: _seed, ...params }, type }: AdjustmentNode) =>
  JSON.stringify([type, Object.entries(params).sort(([a], [b]) => (a < b ? -1 : 1))]);

// Below every preview's revision, so a drawing kept for one is never taken for the other.
let revision = -1e9;

/**
 * Finds a Look again in a reopened project, where every id is new, by what its effects hold: all of them, side by side,
 * exactly as that Look leaves them on this photo. `measure` reads the photo as it was under them. In doubt they stay the
 * person's own work, as does a single effect. `former` are the app's Looks as they were set before; they come from the
 * caller, because their table loads with the photo's measure and never at start-up. True once the layer's Look is known.
 */
export function recogniseLook(
  document: Document, layerId: string, presets: readonly OpPreset[], measure: (before: Document) => LookPhotoAdaptation | null,
  former: readonly OpPreset[] = [],
): boolean {
  const effects = document.layers.find(({ id }) => id === layerId)?.effects ?? [];
  for (let at = 0; at < effects.length; at += 1) {
    const like = [...presets, ...former].filter(({ nodes }) => nodes.length > 1 && nodes.every(({ type }, index) => {
      const held = effects[at + index]?.type;
      return held === type || (type === 'brightness-contrast' && held === 'curves');
    }));
    if (like.length === 0) continue;
    const photo = measure({ ...updateLayer(document, layerId, (layer) => ({ ...layer, effects: effects.slice(0, at) })), revision: revision -= 1 });
    for (const preset of like) {
      const nodes = effects.slice(at, at + preset.nodes.length);
      const made = instantiateOpPresetNodes(preset, '', photo, 1, former.includes(preset) || undefined);
      if (made.some((node, index) => written(node) !== written(nodes[index]!)) || new Set(nodes.map(({ area }) => JSON.stringify(area))).size > 1) continue;
      rememberLook({ preset, strength: 1, photo, nodes: made.map((node, index) => ({ ...nodes[index]!, enabled: node.enabled, opacity: node.opacity })) });
      if (lookOnLayer(effects)) return true;
    }
  }
  return false;
}
