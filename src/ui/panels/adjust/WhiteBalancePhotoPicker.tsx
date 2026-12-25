import { useState } from 'react';
import { sampleWhiteBalancePatch, WHITE_BALANCE_PICK_COPY } from '@/lib/color/whiteBalancePick';
import { documentToSourcePoint } from '@/lib/layer/layerTransform';
import { layerSourceSize, type Layer } from '@/model/Layer';
import { useEditorStore, type ScopeSourceData } from '@/state/editorStore';
import { PhotoPickSurface, photoPointAt } from './PhotoPickSurface';

export interface WhiteBalancePhotoPickerProps {
  layer: Layer;
  sample: ScopeSourceData;
  onPick: (value: { temperature: number; tint: number }) => void;
  onClose: () => void;
}

/**
 * Full-workspace click-to-neutralize overlay for Color Temperature.
 * Reads from the pre-node input sample (`useCurveInput`) so repeated picks
 * never compound a previous white-balance correction.
 */
export function WhiteBalancePhotoPicker({ layer, sample, onPick, onClose }: WhiteBalancePhotoPickerProps) {
  const [feedback, setFeedback] = useState<string | null>(null);
  return <PhotoPickSurface
    data-white-balance-photo-picker="true"
    description={WHITE_BALANCE_PICK_COPY.help}
    hint={feedback ?? WHITE_BALANCE_PICK_COPY.help}
    label={WHITE_BALANCE_PICK_COPY.button}
    onClose={onClose}
    onPointerDown={(event, workspace) => {
      const point = photoPointAt(workspace, event);
      const sourcePoint = layer.type === 'raster' ? documentToSourcePoint(layer, point) : point;
      const { document } = useEditorStore.getState();
      const size = layer.type === 'raster' ? layerSourceSize(layer) : { w: document?.width ?? 1, h: document?.height ?? 1 };
      const result = sampleWhiteBalancePatch(sample, sourcePoint.x / size.w, sourcePoint.y / size.h);
      if (!result.ok) {
        setFeedback(result.message);
        event.currentTarget.focus();
        return;
      }
      onPick({ temperature: result.temperature, tint: result.tint });
      onClose();
    }}
  />;
}
