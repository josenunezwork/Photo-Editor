import { arrowText, countNoun } from '@/lib/shell/copyFormat';

export const LAYER_DUPLICATE_HOST_COPY = {
  title: 'Duplicate Layer',
  close: 'Close',
  loading: 'Loading layer review…',
  loadFailed: 'Layer review could not load. Close this dialog and save your work before reloading the app.',
};

export const LAYER_DUPLICATE_COPY = {
  name: 'Name',
  source: 'Source',
  scope: 'Copy Scope',
  inspect: 'Inspect Included Layers',
  duplicate: 'Duplicate',
  cancel: 'Cancel',
  done: 'Done',
  reviewCurrent: 'Review Current Layer',
  refreshNoSource: 'Open or create a document before reviewing a layer again. Select the layer to copy.',
  refreshBusy: 'Finish the active edit or recovery before reviewing the current layer.',
  activeOnly: 'Copies the active layer, including all layers inside it if it is a group. Other selected layers are not copied.',
  placement: 'The copy is placed after the source and its included layers and clipping run. Clipping relationships may change at the copy’s new position.',
  backingLimit: 'The layer copy was confirmed. Check the canvas to verify its appearance and masks.',
  retired: 'The document or editing state changed. Your proposed name is kept. Choose Review Current Layer to review what will be copied.',
  unavailable: 'The opening source is no longer available for inspection.',
  refused: 'The layer structure and History are unchanged. The name is retained. Review the current layer before trying again.',
  uncertain: 'The result could not be confirmed. Inspect Layers and History before opening another duplication review.',
  publishedFailure: 'A copy was created, but the operation did not finish cleanly. Check Layers and History before continuing.',
  pending: 'Duplicating the reviewed layers…',
};

export function layerDuplicatePath(parts: readonly { position: number; name: string }[]): string {
  return parts.map((part) => `${part.position.toString()}. “${part.name}”`).reduce(
    (path, part) => path ? arrowText(path, part) : part, '',
  );
}

export function layerDuplicateScopeText(layers: number, rasters: number, masks: number): string {
  return [countNoun(layers, 'layer'), countNoun(rasters, 'raster source'), countNoun(masks, 'mask')].join(' · ');
}

export function layerDuplicateRowText(typeLabel: string, mask: boolean): string {
  return mask ? `${typeLabel} · Mask included` : typeLabel;
}

export function layerDuplicateDocumentText(name: string): string {
  return `Document “${name}”`;
}

export function layerDuplicatePublishedText(name: string, path: string): string {
  return `Created “${name}” at ${path}. The copy became the active layer.`;
}
