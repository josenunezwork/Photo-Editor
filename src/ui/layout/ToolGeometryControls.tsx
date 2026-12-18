import { useEditorStore } from '@/state/editorStore';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { LayerTransformFields, normalizedDegrees } from './LayerTransformFields';
import { transformGeometryCopy } from '@/lib/shell/transformGeometryCopy';
import { geometryControlMeta } from '@/lib/shell/toolStatus';
import { layerTransformPosition } from '@/lib/layer/layerQuad';
import type { Layer } from '@/model/Layer';
import { NumberInput } from '@/ui/primitives/NumberInput';

import { toolGeometryDraftCopy } from './toolGeometryDraftCopy';
import { shownGeometry, useToolGeometryDraft } from './useToolGeometryDraft';

/** Numeric geometry shares one draft owner; native placement remains the only mutation path. */
export function ToolGeometryControls({ layer, tool }: { layer: Layer | null; tool: 'move' | 'transform' }) {
  const mode = useEditorStore((state) => state.toolOptions.transformMode ?? 'scale');
  const updateToolOptions = useEditorStore((state) => state.updateToolOptions);
  const workflow = useToolGeometryDraft();
  const disabled = !layer || layer.type !== 'raster' || layer.locked;
  const position = layer ? layerTransformPosition(layer) : null;
  const xMeta = geometryControlMeta('x', layer);
  const yMeta = geometryControlMeta('y', layer);
  const angleMeta = geometryControlMeta('angle', layer);

  return (
    <>
      {tool === 'transform' ? (
        <ToggleGroup
          items={[{ label: transformGeometryCopy.scale, value: 'scale' }, { label: transformGeometryCopy.distort, value: 'distort' }]}
          label={transformGeometryCopy.mode}
          onValueChange={(value) => updateToolOptions({ transformMode: value === 'distort' ? 'distort' : 'scale' })}
          value={mode}
        />
      ) : null}
      <div className="flex items-center gap-2">
        <span className="text-[11px] text-secondary">{toolGeometryDraftCopy.position}</span>
        <div data-geometry-position-field="true" className="w-[88px]">
          <NumberInput
            {...workflow.field('x', shownGeometry(position?.x ?? 0))}
            aria-label={xMeta.ariaLabel}
            disabled={disabled}
            label="X"
            scrub
            step={1}
            tooltip={xMeta.tooltip}
          />
        </div>
        <div data-geometry-position-field="true" className="w-[88px]">
          <NumberInput
            {...workflow.field('y', shownGeometry(position?.y ?? 0))}
            aria-label={yMeta.ariaLabel}
            disabled={disabled}
            label="Y"
            scrub
            step={1}
            tooltip={yMeta.tooltip}
          />
        </div>
      </div>
      {tool === 'transform' ? (
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-secondary">{toolGeometryDraftCopy.angle}</span>
          <div className="w-[78px]">
            <NumberInput
              {...workflow.field('angle', shownGeometry(normalizedDegrees((layer?.rotation ?? 0) * (180 / Math.PI))))}
              aria-label={angleMeta.ariaLabel}
              disabled={disabled}
              label="°"
              scrub
              step={1}
              tooltip={angleMeta.tooltip}
            />
          </div>
        </div>
      ) : null}
      {tool === 'transform' && layer ? <LayerTransformFields key={layer.id} layer={layer} inline /> : null}
      <span aria-atomic="true" className="sr-only" id={workflow.noticeId} role="status">{workflow.notice}</span>
      {workflow.notice ? (
        <span className="max-w-[240px] truncate text-[11px] text-secondary" title={workflow.notice}>
          {workflow.notice}
        </span>
      ) : null}
    </>
  );
}
