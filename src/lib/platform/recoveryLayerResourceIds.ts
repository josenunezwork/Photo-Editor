/** The names a recovery copy stores its pixels under: one per layer and kind. They are in every stored copy, so they never change. */
export const DEEP_SOURCE_RESOURCE_PREFIX = 'deep/';

export const layerSourceResourceId = (layerId: string): string => `source/${layerId}`;
export const layerDeepSourceResourceId = (layerId: string): string => `${DEEP_SOURCE_RESOURCE_PREFIX}${layerId}`;
export const layerMaskResourceId = (layerId: string): string => `mask/${layerId}`;
export const selectionResourceId = (): string => 'selection/document';
