export interface LayerThumbnail {
  layer?: string;
  mask?: string;
}

type SetState = (partial: Partial<LayerThumbnailSliceState>) => void;

export interface LayerThumbnailSliceState {
  layerThumbnails: Record<string, LayerThumbnail>;
}

export interface LayerThumbnailSlice {
  layerThumbnails: Record<string, LayerThumbnail>;
  setLayerThumbnails: (thumbnails: Record<string, LayerThumbnail>) => void;
}

export interface LayerThumbnailSlicePorts {
  set: SetState;
  assertWorkspaceMutationAllowed(): void;
}

export function createLayerThumbnailSlice(ports: LayerThumbnailSlicePorts): LayerThumbnailSlice {
  const { set, assertWorkspaceMutationAllowed } = ports;

  return {
    layerThumbnails: {},
    setLayerThumbnails: (thumbnails) => { assertWorkspaceMutationAllowed(); set({ layerThumbnails: thumbnails }); },
  };
}
