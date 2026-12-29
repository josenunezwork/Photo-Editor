/** A Photoshop file whose layers come out looking different here than its own finished picture opens as that picture. */
import { aiMadeIn } from '@/lib/layer/aiMade';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import type { ParsedPhotoshopDocument, PhotoshopWarning } from './photoshop';

export const LAYERS_LOOK_DIFFERENT = {
  asOnePicture: 'Its layers look different here, so it came in as one picture, the way it was saved.',
  withLayers: 'Its layers look different here than in the program that saved it.',
} as const;

const note = (message: string, loses: 'part' | 'look'): PhotoshopWarning => ({ code: 'layers-look-different', loses, message, severity: 'lossy' });

/** `parsed` with its finished picture as its only layer. What was said of single layers no longer holds; what holds for the whole file does. */
export function photoshopAsOnePicture(parsed: ParsedPhotoshopDocument): ParsedPhotoshopDocument {
  const picture = parsed.compositeAsset;
  if (!picture) throw new Error('This Photoshop file holds no finished picture.');
  const { activeLayerId: _active, layers: _layers, originalEmbeddedSources: _sources, ...rest } = parsed.document;
  const aiMade = aiMadeIn(parsed.document);
  const layer = createRasterLayer({ name: 'Picture', width: picture.width, height: picture.height, aiMade });
  return {
    ...parsed,
    canCompareLayers: false,
    document: createDocument({ ...rest, activeLayerId: layer.id, layers: [layer] }),
    fidelity: 'lossy',
    layerAssets: { [layer.id]: picture },
    maskAssets: {},
    warnings: [note(LAYERS_LOOK_DIFFERENT.asOnePicture, 'part'), ...parsed.warnings.filter(({ code, layerId }) => layerId === undefined && WHOLE_FILE.has(code))],
  };
}

const WHOLE_FILE: ReadonlySet<string> = new Set(['color-mode-converted', 'precision-converted', 'color-profile-assumed']);

/** For a person who asked for the layers all the same. */
export const withLayersThatLookDifferent = (parsed: ParsedPhotoshopDocument): ParsedPhotoshopDocument => (
  { ...parsed, warnings: [note(LAYERS_LOOK_DIFFERENT.withLayers, 'look'), ...parsed.warnings] }
);
