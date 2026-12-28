import { instantiateOpPresetNodes, type LookPhotoAdaptation, type OpPreset } from '@/engine/ops/presets';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { updateLayer, type Document } from '@/model/Document';

import { defaultsForOp, sameParamValue, withDefaults } from './lookNodeCompare';
import { lookOnLayer, rememberLook } from './lookOnLayer';

/**
 * Covers last-digit serialization rounding and small permille-quantized photo-adaptation drift
 * (such as a 1-pixel readback shift on a 256 px sample), while keeping hand edits distinct.
 */
const PARAM_TOLERANCE = 5e-3;

/**
 * All a Look decides but strength. A grain's seed is drawn anew at every use and is nobody's choice.
 * Default parameter values are filled in before comparing so a file that omits defaults still matches,
 * and numbers are compared with a small tolerance so rounding or minor readback drift never breaks recognition.
 */
function sameLookNode(made: AdjustmentNode, held: AdjustmentNode): boolean {
  if (made.type !== held.type) return false;
  const defaults = defaultsForOp(made.type);
  const { seed: _madeSeed, ...madeParams } = withDefaults(defaults, made.params);
  const { seed: _heldSeed, ...heldParams } = withDefaults(defaults, held.params);
  return sameParamValue(madeParams, heldParams, PARAM_TOLERANCE);
}

// Below every preview's revision, so a drawing kept for one is never taken for the other.
let revision = -1e9;

/**
 * Finds a Look again in a reopened project, where every id is new, by what its effects hold: all of them, side by side,
 * as that Look leaves them on this photo. `measure` reads the photo as it was under them. In doubt they stay the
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
      if (new Set(nodes.map(({ area }) => JSON.stringify(area))).size > 1) continue;
      const isFormer = former.includes(preset) || undefined;
      const made = instantiateOpPresetNodes(preset, '', photo, 1, isFormer);
      const matched = made.every((node, index) => sameLookNode(node, nodes[index]!))
        ? made
        : photo !== null
          ? (() => {
              const unadapted = instantiateOpPresetNodes(preset, '', null, 1, isFormer);
              return unadapted.every((node, index) => sameLookNode(node, nodes[index]!)) ? unadapted : null;
            })()
          : null;
      if (!matched) continue;
      // Preserve the clean measured `photo` even when the unadapted fallback matched, so the next Look fits the photo.
      rememberLook({ preset, strength: 1, photo, nodes: matched.map((node, index) => ({ ...nodes[index]!, enabled: node.enabled, opacity: node.opacity })) });
      if (lookOnLayer(effects)) return true;
    }
  }
  return false;
}
