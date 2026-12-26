import type { LayeredExportWarning } from '@/lib/project/layeredExportWorkflow';
import { countText } from '@/lib/shell/copyFormat';

/** One thing that changes in a layered file: a plain sentence, and the layers it is about. */
export interface LayeredExportLoss {
  readonly text: string;
  readonly layers: readonly string[];
}

/** What a document has and the file has no place for, said in one sentence. */
const NOT_IN_THE_FILE: Readonly<Record<string, string>> = {
  'selection-not-exported': 'the selection',
  'saved-selections-not-exported': 'saved selections',
  'guides-not-exported': 'guides',
  'annotations-not-exported': 'pinned notes',
  'layout-frames-not-exported': 'layout frames',
  'size-link-not-exported': 'links to other sizes',
  'icc-profile-not-exported': 'the color profile the photo came with',
};

const SIMILAR_BLEND = 'The blend mode changes to a similar one, so colors may look different.';
const NORMAL_BLEND = 'The blend mode becomes Normal, so the picture may look different.';
const TEXT_AS_PICTURE = 'Text becomes a picture and can no longer be edited.';
const EFFECTS_DIFFER = 'Layer effects may look a little different in Photoshop.';
const WHOLE_PIXELS = 'The position is rounded to whole pixels.';
const OUT_OF_GROUP = 'Moved out of a group that could not be read.';
const LAYERS_OWN_ADJUSTMENTS = 'Adjustments on the layer itself are left out.';

/** A layer that is left out altogether; whatever else the writer says about it no longer matters. */
const LAYER_LEFT_OUT: Readonly<Record<string, string>> = {
  'adjustment-layer-not-exported': 'Adjustment layers are left out.',
  'adjustment-layer-omitted': 'Adjustment layers are left out.',
};

/** The writers name formats and their parts; a person reads these. SVG already says it in its own plain words. */
const PLAIN: Readonly<Record<string, string>> = {
  ...LAYER_LEFT_OUT,
  'adjustments-not-exported': LAYERS_OWN_ADJUSTMENTS,
  'effects-not-editable': LAYERS_OWN_ADJUSTMENTS,
  'disabled-effects-not-exported': 'Adjustments that are switched off are left out.',
  'layer-drawn-as-shown': 'Written the way they look here. Their size, turn, adjustments and mask settings can no longer be changed.',
  'group-mask-not-exported': 'Masks on groups are left out, so all of the group shows.',
  'mask-not-editable': 'Masks are left out, so hidden parts show again.',
  'mask-pixels-not-exported': 'The mask could not be read and is left out.',
  'mask-properties-not-exported': 'The feather, density, invert and offset of the mask are left out.',
  'mask-unlink-not-exported': 'The mask moves together with its layer again.',
  'styles-not-editable': 'Layer effects, such as shadows and outlines, are left out.',
  'disabled-layer-styles-not-exported': 'Layer effects that are switched off are left out.',
  'layer-style-order-changed': EFFECTS_DIFFER,
  'layer-style-blend-mode-normalized': EFFECTS_DIFFER,
  'layer-style-singleton-dropped': 'Photoshop has room for one of each layer effect, so a second one is left out.',
  'smart-object-rasterized-on-export': 'Smart Objects become plain pictures, without their originals.',
  'photo-frame-rasterized': 'Photo frames become plain pictures.',
  'vector-rasterized-on-export': 'Shapes become pictures and can no longer be edited.',
  'text-rasterized-on-export': TEXT_AS_PICTURE,
  'editable-text-rasterized': TEXT_AS_PICTURE,
  'text-layout-approximated-on-export': 'Text stays text. Another program may set its lines a little differently.',
  'rotation-not-exported': 'Rotation is left out.',
  'scale-not-exported': 'Scaling is left out, so the original size shows.',
  'display-transform-not-exported': 'Size and rotation are left out, so the original shows.',
  'perspective-not-exported': 'Perspective is left out.',
  'clipping-not-exported': 'Clipping is left out, so all of the layer shows.',
  'blend-if-not-exported': 'Blend If is left out, so parts it hid show again.',
  'legacy-blend-family-approximated': SIMILAR_BLEND,
  'luminance-blend-approximated': SIMILAR_BLEND,
  'addition-blend-approximated': SIMILAR_BLEND,
  'legacy-blend-approximated': SIMILAR_BLEND,
  'unsupported-blend-mode-exported-normal': NORMAL_BLEND,
  'blend-mode-fallback': NORMAL_BLEND,
  'fractional-position-rounded': WHOLE_PIXELS,
  'offset-rounded': WHOLE_PIXELS,
  'invalid-parent-exported-at-root': OUT_OF_GROUP,
  'invalid-layer-parent': OUT_OF_GROUP,
  'bit-depth-reduced': 'Colors go from 16 to 8 bits.',
  'dpi-rounded': 'The resolution becomes a whole number.',
  'flattened-editability-sacrificed': 'All layers become one picture.',
  'composite-preview-omitted': 'Some programs will show no small picture of this file.',
};

const list = new Intl.ListFormat('en', { type: 'conjunction' });

/** What the person reads before the file is made: each change once, with the layers it happens to. */
export function layeredExportLosses(warnings: readonly LayeredExportWarning[]): LayeredExportLoss[] {
  const leftOut = new Set(warnings.filter(({ code }) => LAYER_LEFT_OUT[code]).map(({ layerId }) => layerId));
  const codes = new Set(warnings.map(({ code }) => code));
  const missing = Object.entries(NOT_IN_THE_FILE).flatMap(([code, name]) => codes.has(code) ? [name] : []);
  const layersByText = new Map<string, Map<string, string>>();
  for (const { code, layerId, layerName, message } of warnings) {
    if (NOT_IN_THE_FILE[code] || (layerId && leftOut.has(layerId) && !LAYER_LEFT_OUT[code])) continue;
    const text = PLAIN[code] ?? message;
    const layers = layersByText.get(text) ?? new Map<string, string>();
    if (layerName && !text.includes(layerName)) layers.set(layerId ?? layerName, layerName);
    layersByText.set(text, layers);
  }
  return [
    ...[...layersByText].map(([text, layers]) => ({ text, layers: [...layers.values()] })),
    ...(missing.length > 0 ? [{ text: `Not in the file: ${list.format(missing)}.`, layers: [] }] : []),
  ];
}

const NAMES_SHOWN = 6;

/** "Sky, Handle and 12 more" */
export function lossLayersText(names: readonly string[]): string {
  const more = names.length - NAMES_SHOWN;
  return more > 0 ? `${names.slice(0, NAMES_SHOWN).join(', ')} and ${countText(more)} more` : names.join(', ');
}
