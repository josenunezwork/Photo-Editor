/** What a TIFF does not hold of a document. The app writes TIFF as one flat picture; other programs also keep layers in it. */
import { isPhotoFrame } from '@/lib/layer/photoFrame';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { SavedSelection } from '@/model/SavedSelection';

export type TiffExportScope = 'document' | 'selection' | 'active-layer';

function layersInTheFile(document: Document, scope: TiffExportScope, activeLayerId: string | null): readonly Layer[] {
  if (scope !== 'active-layer') return document.layers;
  const included = new Set([activeLayerId]);
  for (let before = 0; before !== included.size;) {
    before = included.size;
    for (const layer of document.layers) if (layer.parentId && included.has(layer.parentId)) included.add(layer.id);
  }
  return document.layers.filter(({ id }) => included.has(id));
}

const list = new Intl.ListFormat('en', { type: 'conjunction' });
const named = (parts: readonly (readonly [boolean, string])[]) => parts.flatMap(([there, name]) => there ? [name] : []);

/** At most two short sentences, and only about what this document has. */
export function tiffExportLossNotes(
  document: Document, savedSelections: readonly SavedSelection[], scope: TiffExportScope = 'document', activeLayerId = document.activeLayerId,
): string[] {
  const layers = layersInTheFile(document, scope, activeLayerId);
  const some = (test: (layer: Layer) => unknown) => layers.some((layer) => Boolean(test(layer)));
  const flattened = named([
    [layers.length > 1, 'layers'],
    [some(({ hasMask }) => hasMask), 'masks'],
    [some(({ text }) => text), 'text'],
    [some((layer) => layer.vector && !isPhotoFrame(layer)), 'shapes'],
    [some(isPhotoFrame), 'photo frames'],
    [some(({ smartObject }) => smartObject), 'Smart Objects'],
    [some(({ effects, type }) => type === 'adjustment' || effects.length > 0), 'adjustments'],
    [some(({ styles }) => styles.length > 0), 'layer effects'],
  ]);
  const missing = scope === 'active-layer' ? [] : named([
    [savedSelections.length > 0, 'saved selections'],
    [document.guides.length > 0, 'guides'],
    [document.annotations.length > 0, 'pinned notes'],
    [document.layoutFrames.length > 0, 'layout frames'],
  ]);
  return [
    ...(flattened.length > 0 ? [`TIFF saves one flat picture, so ${list.format(flattened)} can’t be edited in it.`] : []),
    ...(missing.length > 0 ? [`Not in the file: ${list.format(missing)}.`] : []),
  ];
}
