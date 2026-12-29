import type { Layer } from '@/model/Layer';

import type { REPAIR_LAYER_NAMES } from './repairLayerNames';

/**
 * The layer Ask lays over the place where it took something out. Only the type of the shared name is read: workers load
 * this file, and the names lie in the page's own chunk, which would bring them the whole interface.
 */
export const MARK_REMOVAL_LAYER_NAME: typeof REPAIR_LAYER_NAMES.removal = 'Mark Removal';

/** A piece of the photo itself on a layer of its own: it belongs to one place of the photo and goes wherever that goes. */
export const isPhotoPatch = (layer: Layer): boolean => layer.type === 'raster' && !layer.text && !layer.vector && layer.name === MARK_REMOVAL_LAYER_NAME;
