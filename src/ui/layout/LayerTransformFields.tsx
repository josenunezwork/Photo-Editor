import { useRef, useState } from 'react';

import { layerTransformSize } from '@/lib/layer/layerQuad';
import { layerDocumentCorners } from '@/lib/layer/layerTransform';
import { layerSourceSize, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { DraftNumberInput } from '@/ui/primitives/DraftNumberInput';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';

import { transformGeometryCopy as copy } from '@/lib/shell/transformGeometryCopy';

/** Both numeric surfaces use the same source geometry and native History actions. */
export function LayerTransformFields({ layer, showMode = true }: { layer: Layer; showMode?: boolean }) {
  const [linked, setLinked] = useState(true);
  const [unit, setUnit] = useState('px');
  const mode = useEditorStore((state) => state.toolOptions.transformMode ?? 'scale');
  const updateToolOptions = useEditorStore((state) => state.updateToolOptions);
  const actions = useCanvasActions();
  const source = useRef(useEditorStore.getState().document);
  const size = layerTransformSize(layer);
  const original = layerSourceSize(layer);
  const corners = layerDocumentCorners(layer);
  const disabled = layer.locked || layer.type !== 'raster';
  const guard = (apply: () => void) => {
    const state = useEditorStore.getState();
    if (state.document !== source.current || state.document?.activeLayerId !== layer.id
      || state.effectDraft || state.opacityDraft || state.automationDocumentIsolationActive
      || state.automationIsolationQuarantine || state.studioPublicationTransitionQuarantine
      || actions?.isCanvasEditActive?.()) return;
    apply();
  };
  const resize = (axis: 'w' | 'h', value: number) => guard(() => {
    const px = unit === '%' ? value * original[axis] / 100 : value;
    const ratio = px / size[axis];
    useEditorStore.getState().setLayerSize(layer.id, {
      w: axis === 'w' ? px : linked ? size.w * ratio : size.w,
      h: axis === 'h' ? px : linked ? size.h * ratio : size.h,
    });
  });
  const focus = () => { source.current = useEditorStore.getState().document; };
  return (
    <div className="space-y-2">
      {showMode ? <ToggleGroup
        items={[{ label: copy.scale, value: 'scale' }, { label: copy.distort, value: 'distort' }]}
        label={copy.mode}
        onValueChange={(value) => updateToolOptions({ transformMode: value === 'distort' ? 'distort' : 'scale' })}
        value={mode}
      /> : null}
      <div className="flex items-center gap-2">
        <label className="flex items-center gap-1 text-[11px] text-secondary">
          <input aria-label={copy.linked} checked={linked} onChange={(event) => setLinked(event.currentTarget.checked)} type="checkbox" />
          {copy.linked}
        </label>
        <ToggleGroup items={[{ label: copy.px, value: 'px' }, { label: copy.percent, value: '%' }]} label={copy.units} onValueChange={setUnit} value={unit} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        {(['w', 'h'] as const).map((axis) => (
          <DraftNumberInput
            aria-label={axis === 'w' ? copy.width : copy.height}
            disabled={disabled}
            key={axis + unit}
            label={(axis === 'w' ? 'W ' : 'H ') + unit}
            min={unit === '%' ? 100 / original[axis] : 1}
            onCommit={(value) => resize(axis, value)}
            onFocus={focus}
            step={0.1}
            value={Math.round((unit === '%' ? size[axis] / original[axis] * 100 : size[axis]) * 100) / 100}
          />
        ))}
      </div>
      {mode === 'distort' ? corners.map((corner, index) => (
        <div className="space-y-1" key={index}>
          <div className="text-[11px] text-secondary">{copy.corners[index]}</div>
          <div className="grid grid-cols-2 gap-2">
            {(['x', 'y'] as const).map((axis) => (
              <DraftNumberInput
                aria-label={copy.corners[index] + ' ' + axis.toUpperCase()}
                disabled={disabled}
                key={axis}
                label={axis.toUpperCase()}
                onCommit={(value) => guard(() => useEditorStore.getState().setLayerCorner(layer.id, index, { ...corner, [axis]: value }))}
                onFocus={focus}
                step={0.1}
                value={Math.round(corner[axis] * 100) / 100}
              />
            ))}
          </div>
        </div>
      )) : null}
    </div>
  );
}
