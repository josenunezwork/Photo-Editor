import { isLineUpLayerLocked, useLineUpPhotosDialog } from '@/lib/shell/lineUpPhotosState';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

export const closeLineUpPhotos = () => { useLineUpPhotosDialog.setState({ open: false }); };

/** The photo that stays still: a locked one if there is one, else the first. */
export const chooseDefaultLineUpBaseId = (doc: Document, inputs: readonly Layer[]) =>
  inputs.find((l) => isLineUpLayerLocked(doc, l))?.id ?? inputs[0]?.id ?? '';
