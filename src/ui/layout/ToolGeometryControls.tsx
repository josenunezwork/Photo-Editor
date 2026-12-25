import { useEditorStore } from '@/state/editorStore';
import { LayerSetTransformFields } from './LayerSetTransformFields';
import { LayerTransformFields, normalizedDegrees } from './LayerTransformFields';
import { transformGeometryCopy } from '@/lib/shell/transformGeometryCopy';
import { geometryControlMeta } from '@/lib/shell/geometryControlMeta';
import { layerContentPosition } from '@/lib/layer/layerContentGeometry';
import { locksOn } from '@/lib/layer/layerLocks';
import { layerSetTarget } from '@/lib/layer/layerSetTransform';
import { groupContentBounds } from '@/lib/layer/groupContentBounds';
import type { TransformMode } from '@/model/EditorValueTypes';
import type { Layer } from '@/model/Layer';
import { NumberInput } from '@/ui/primitives/NumberInput';

import { MoveSetPosition } from './MoveSetPosition';
import { GlyphSegment } from './OptionGlyphControls';
import { TRANSFORM_GLYPHS } from './optionGlyphs';
import { toolGeometryDraftCopy } from './toolGeometryDraftCopy';
import { shownGeometry, useToolGeometryDraft } from './useToolGeometryDraft';

// Same tight label gap and inset as the W and H fields, so the unit fits beside a five-character figure.
const FIELD_SEAT = 'min-w-0 [&>label]:gap-1 [&>label>span]:min-w-0';

/** On a group or several selected layers, Transform edits their shared frame and Move their shared place; anything else edits the one layer. */
export function ToolGeometryControls({ layer, tool }: { layer: Layer | null; tool: 'move' | 'transform' }) {
  const selectedLayerIds = useEditorStore((state) => state.selectedLayerIds);
  const several = layer?.type === 'group' || selectedLayerIds.length > 1;
  // Read only when there may be a set, so one layer's slider previews leave the bar alone.
  const document = useEditorStore((state) => (tool === 'transform' && several ? state.document : null));
  const set = document ? layerSetTarget(document, layer?.id, selectedLayerIds) : null;
  if (tool === 'move' && several) return <MoveSetPosition />;
  return set ? <LayerSetTransformFields inline target={set} /> : <LayerGeometryControls key={tool} layer={layer} tool={tool} />;
}

/** Numeric geometry shares one draft owner; native placement remains the only mutation path. Keyed by tool: a refusal goes with its field. */
function LayerGeometryControls({ layer, tool }: { layer: Layer | null; tool: 'move' | 'transform' }) {
  const mode = useEditorStore((state) => state.toolOptions.transformMode ?? 'scale');
  const updateToolOptions = useEditorStore((state) => state.updateToolOptions);
  const workflow = useToolGeometryDraft();
  // Its own lock, or that of a group it is in: the fields name the one to unlock.
  const lock = useEditorStore((state) => layer && state.document ? locksOn(state.document, layer)[0] ?? null : null);
  const held = layer && lock ? { locked: true, name: lock.name, type: layer.type } : layer;
  const disabled = !layer || layer.type !== 'raster' || lock !== null;
  const groupDocument = useEditorStore((state) => layer?.type === 'group' ? state.document : null);
  const position = groupDocument && layer ? groupContentBounds(groupDocument, layer.id) : layer ? layerContentPosition(layer) : null;
  const xMeta = geometryControlMeta('x', held);
  const yMeta = geometryControlMeta('y', held);
  const angleMeta = geometryControlMeta('angle', held);

  return (
    <>
      <div className="flex items-center gap-2">
        <div data-geometry-position-field="true" className={`w-[88px] max-[1180px]:w-[80px] ${FIELD_SEAT}`}>
          <NumberInput
            {...workflow.field('x', shownGeometry(position?.x ?? 0))}
            aria-label={xMeta.ariaLabel}
            disabled={disabled}
            label="X"
            className="!pl-1"
            expression
            scrub
            step={1}
            tooltip={xMeta.tooltip}
            unit="px"
          />
        </div>
        <div data-geometry-position-field="true" className={`w-[88px] max-[1180px]:w-[80px] ${FIELD_SEAT}`}>
          <NumberInput
            {...workflow.field('y', shownGeometry(position?.y ?? 0))}
            aria-label={yMeta.ariaLabel}
            disabled={disabled}
            label="Y"
            className="!pl-1"
            expression
            scrub
            step={1}
            tooltip={yMeta.tooltip}
            unit="px"
          />
        </div>
      </div>
      {tool === 'transform' ? (
        <div className={`w-[104px] max-[1180px]:w-[92px] ${FIELD_SEAT}`}>
          <NumberInput
            {...workflow.field('angle', shownGeometry(normalizedDegrees((layer?.rotation ?? 0) * (180 / Math.PI))))}
            aria-label={angleMeta.ariaLabel}
            disabled={disabled}
            label={toolGeometryDraftCopy.angle}
            className="!pl-1"
            expression
            scrub
            step={1}
            tooltip={angleMeta.tooltip}
            unit="°"
          />
        </div>
      ) : null}
      {tool === 'transform' ? (
        <GlyphSegment
          glyphs={TRANSFORM_GLYPHS}
          items={[
            { label: transformGeometryCopy.scale, tooltip: transformGeometryCopy.scaleHint, value: 'scale' },
            { label: transformGeometryCopy.distort, tooltip: transformGeometryCopy.distortHint, value: 'distort' },
            { label: transformGeometryCopy.perspective, tooltip: transformGeometryCopy.perspectiveHint, value: 'perspective' },
          ]}
          label={transformGeometryCopy.mode}
          onValueChange={(value) => updateToolOptions({ transformMode: value as TransformMode })}
          value={mode}
        />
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
