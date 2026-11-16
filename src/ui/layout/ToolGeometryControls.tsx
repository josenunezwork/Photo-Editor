import { useEditorStore } from '@/state/editorStore';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import * as Popover from '@radix-ui/react-popover';
import { LayerTransformFields } from './LayerTransformFields';
import { transformGeometryCopy } from '@/lib/shell/transformGeometryCopy';
import { geometryControlMeta } from '@/lib/shell/toolStatus';
import type { Layer } from '@/model/Layer';
import { NumberInput } from '@/ui/primitives/NumberInput';

import { toolGeometryDraftCopy } from './toolGeometryDraftCopy';
import { useToolGeometryDraft } from './useToolGeometryDraft';

/** Numeric geometry shares one draft owner; native placement remains the only mutation path. */
export function ToolGeometryControls({ layer, tool }: { layer: Layer | null; tool: 'move' | 'transform' }) {
  const mode = useEditorStore((state) => state.toolOptions.transformMode ?? 'scale');
  const updateToolOptions = useEditorStore((state) => state.updateToolOptions);
  const workflow = useToolGeometryDraft();
  const disabled = !layer || layer.type !== 'raster' || layer.locked;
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
        <div className="w-[72px]">
          <NumberInput
            {...workflow.field('x', layer?.offset.x ?? 0)}
            aria-label={xMeta.ariaLabel}
            disabled={disabled}
            label="X"
            step={1}
            tooltip={xMeta.tooltip}
          />
        </div>
        <div className="w-[72px]">
          <NumberInput
            {...workflow.field('y', layer?.offset.y ?? 0)}
            aria-label={yMeta.ariaLabel}
            disabled={disabled}
            label="Y"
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
              {...workflow.field('angle', Math.round((layer?.rotation ?? 0) * (180 / Math.PI) * 10) / 10)}
              aria-label={angleMeta.ariaLabel}
              disabled={disabled}
              label="°"
              step={0.1}
              tooltip={angleMeta.tooltip}
            />
          </div>
        </div>
      ) : null}
      {tool === 'transform' && layer ? (
        <Popover.Root>
          <Popover.Trigger className="focus-ring h-7 shrink-0 rounded border border-border bg-panel px-2 text-[11px] text-secondary hover:bg-hover">{transformGeometryCopy.numbers}</Popover.Trigger>
          <Popover.Portal>
            <Popover.Content aria-label={transformGeometryCopy.numbers} className="z-50 w-[300px] rounded border border-border bg-panel p-3 shadow-xl" sideOffset={6}>
              <LayerTransformFields key={layer.id} layer={layer} showMode={false} />
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      ) : null}
      <span aria-atomic="true" className="sr-only" id={workflow.noticeId} role="status">{workflow.notice}</span>
      {workflow.notice ? (
        <span className="max-w-[240px] truncate text-[11px] text-secondary" title={workflow.notice}>
          {workflow.notice}
        </span>
      ) : null}
    </>
  );
}
