export interface LayerThumbnail {
  layer?: string;
  mask?: string;
}

type SetState = (
  partial: Partial<LayerThumbnailSliceState> | ((state: LayerThumbnailSliceState) => Partial<LayerThumbnailSliceState>),
) => void;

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

function sameThumbnails(left: Record<string, LayerThumbnail>, right: Record<string, LayerThumbnail>): boolean {
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => {
    const other = right[key];
    return other !== undefined && left[key].layer === other.layer && left[key].mask === other.mask;
  });
}

export function createLayerThumbnailSlice(ports: LayerThumbnailSlicePorts): LayerThumbnailSlice {
  const { set, assertWorkspaceMutationAllowed } = ports;

  return {
    layerThumbnails: {},
    setLayerThumbnails: (thumbnails) => { assertWorkspaceMutationAllowed(); set((state) => (sameThumbnails(state.layerThumbnails, thumbnails) ? {} : { layerThumbnails: thumbnails })); },
  };
}
