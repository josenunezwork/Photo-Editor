import { countNoun } from '@/lib/shell/copyFormat';

export const LAYER_DUPLICATE_HOST_COPY = {
  title: 'Duplicate Layer',
  close: 'Close',
  loading: 'Loading layer review…',
  loadFailed: 'Duplicate Layer could not load. Save your work, then reload the app.',
};

export const LAYER_DUPLICATE_COPY = {
  name: 'Name',
  undo: 'Undo',
  created: (name: string, count = 1) => count > 1 ? `Duplicated ${countNoun(count, 'layer')}.` : `Created “${name}”.`,
  selectionMissesLayer: 'The selection doesn’t cover this layer, so nothing was copied.',
  source: 'Source',
  inspect: 'Inspect Included Layers',
  duplicate: 'Duplicate',
  cancel: 'Cancel',
  done: 'Done',
  reviewCurrent: 'Review Current Layer',
  refreshNoSource: 'Open or create a document before reviewing a layer again. Select the layer to copy.',
  refreshBusy: 'Finish the active edit or recovery before reviewing the current layer.',
  activeOnly: 'Copies the named layer and any layers inside it.',
  selected: 'Copies the selected layers and any layers inside them.',
  backingLimit: 'The layer copy was confirmed. Check the canvas to verify its appearance and masks.',
  retired: 'Something changed while this was open. Your name is kept. Choose Review Current Layer to see what will be copied.',
  unavailable: 'That layer is no longer available to inspect.',
  refused: 'Nothing was copied. Your name is kept. Review the current layer before trying again.',
  uncertain: 'Could not confirm the copy. Check Layers and History before trying again.',
  publishedFailure: 'The copy was made, but something went wrong afterward. Check Layers and History before continuing.',
  pending: 'Duplicating the reviewed layers…',
};

