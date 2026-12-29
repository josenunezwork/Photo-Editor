import type { Layer } from '@/model/Layer';

import { REPAIR_LAYER_NAMES } from './repairLayerNames';

/** The layer Ask lays over the place where it took something out. */
export const MARK_REMOVAL_LAYER_NAME = REPAIR_LAYER_NAMES.removal;

/** A piece of the photo itself on a layer of its own: it belongs to one place of the photo and goes wherever that goes. */
export const isPhotoPatch = (layer: Layer): boolean => layer.type === 'raster' && !layer.text && !layer.vector && layer.name === MARK_REMOVAL_LAYER_NAME;
