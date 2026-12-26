import { useEffect, useId, useRef, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { FlipHorizontal, FlipVertical, Link2, RotateCcw, RotateCw, Unlink2 } from 'lucide-react';

import { layerContentCorners, layerContentSourceBox } from '@/lib/layer/layerContentBounds';
import { layerContentPosition, layerContentSize, layerWithContentCorners } from '@/lib/layer/layerContentGeometry';
import { layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import { layerSourceSize, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { sizeLayer } from '@/state/sharpLayerScale';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { transformGeometryCopy as copy } from '@/lib/shell/transformGeometryCopy';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { POPOVER_COLLISION_PADDING } from '@/ui/primitives/menuStyles';
import { TooltipIconButton } from '@/ui/primitives/TooltipIconButton';
import { LayerTransformNumberInput } from './LayerTransformNumberInput';

/** Shown beside the link toggle between W and H. */
export const KEEP_PROPORTIONS = 'Keep proportions';

/** The Inspector's rows: X Y, W H and Angle Scale share two columns, with the proportions link in the gap between them. */
export const INSPECTOR_PAIR_CLASS = 'grid grid-cols-[minmax(0,1fr)_24px_minmax(0,1fr)] items-center gap-x-1 gap-y-2';

/** The options bar's sizes. They tighten in a narrow window, so the last one is never cut off. */
const INLINE_SIZE_CLASS = 'flex items-center gap-2 max-[1180px]:gap-1 [&>div]:w-[92px] max-[1180px]:[&>div]:w-[84px] [&>div:last-child]:w-[98px] max-[1180px]:[&>div:last-child]:w-[86px]';
/** A refused figure's reason stays in view at the end of a bar that has no room left for it. */
export const INLINE_NOTE_CLASS = ' sticky right-0 whitespace-nowrap bg-panel-raised px-2';

/** An angle is accepted modulo 360 and shown in (-180, 180], so 400 reads 40. */
export function normalizedDegrees(degrees: number): number {
  if (!Number.isFinite(degrees)) return 0;
  const turned = ((degrees % 360) + 360) % 360;
  const value = turned > 180 ? turned - 360 : turned;
  return Math.abs(value) < 1e-9 ? 0 : value;
}

/** Another edit is still open, so a typed figure or a turn must wait for it. */
export function transformEditBlocked(actions: ReturnType<typeof useCanvasActions>): boolean {
  const state = useEditorStore.getState();
  const tabs = useDocumentTabsStore.getState();
  return Boolean(state.effectDraft || state.opacityDraft || state.automationDocumentIsolationActive
    || state.automationIsolationQuarantine || state.studioPublicationTransitionQuarantine
    || tabs.busy || tabs.transitioning || tabs.automationLease || tabs.automationIsolation
    || actions?.isCanvasEditActive?.());
}

/** Both numeric surfaces use exact source geometry and native History actions. */
export function LayerTransformFields({ layer, inline = false, showPosition = false }: { layer: Layer; inline?: boolean; showPosition?: boolean }) {
  const [linked, setLinked] = useState(true);
  const mode = useEditorStore((state) => state.toolOptions.transformMode ?? 'scale');
  const actions = useCanvasActions();
  const source = useRef(useEditorStore.getState().document);
  const size = layerContentSize(layer);
  const position = showPosition ? layerContentPosition(layer) : layer.offset;
  const original = layerContentSourceBox(layer) ?? layerSourceSize(layer);
  const corners = layerContentCorners(layer);
  const [refusal, setRefusal] = useState('');
  // The field whose typed value was refused; it carries aria-invalid until the document or a later edit moves on.
  const [invalidField, setInvalidField] = useState<string | null>(null);
  const reasonId = useId();
  useEffect(() => { setRefusal(''); setInvalidField(null); }, [layer]);
  const refuse = (field: string | null, reason: string) => { setInvalidField(field); setRefusal(reason); };
  const invalid = (field: string) => invalidField === field && refusal
    ? { 'aria-invalid': true as const, 'aria-describedby': reasonId } : {};
  // The store refuses a layer inside a locked group; without this the typed figure would vanish with no reason.
  const groupLocked = useEditorStore((state) => !layer.locked && state.document !== null && layerHasLockedAncestry(state.document, layer));
  const disabledReason = layer.locked ? copy.lockedReason : groupLocked ? copy.groupLockedReason : layer.type !== 'raster' ? copy.notPixelReason(layer.type) : null;
  const disabled = disabledReason !== null;
  // A refused value keeps the old one; the status line says why instead of letting it vanish.
  const guard = (apply: () => void) => {
    const state = useEditorStore.getState();
    if (state.document !== source.current || state.document?.activeLayerId !== layer.id) {
      refuse(null, copy.layerChanged);
      return;
    }
    if (transformEditBlocked(actions)) {
      refuse(null, copy.finishEditFirst);
      return;
    }
    refuse(null, '');
    apply();
  };
  const axisMin = (axis: 'w' | 'h') => {
    if (!linked) return 1;
    const other = axis === 'w' ? 'h' : 'w';
    return size[other] > 0 ? Math.max(1, size[axis] / size[other]) : 1;
  };
  const applySize = (axis: 'w' | 'h', value: number) => {
    const other = axis === 'w' ? 'h' : 'w';
    const min = axisMin(axis);
    if (value < min) {
      refuse(axis, copy.belowMin(axis === 'w' ? copy.widthName : copy.heightName, Math.ceil(min * 10) / 10, 'px'));
      return;
    }
    // Multiply before dividing and floor at 1 so a value right on axisMin never underflows to 0.9999999999999999.
    const companion = linked ? Math.max(1, size[other] * value / size[axis]) : size[other];
    sizeLayer(layer.id, {
      w: axis === 'w' ? value : companion,
      h: axis === 'h' ? value : companion,
    });
  };
  const setPosition = (axis: 'x' | 'y', value: number) => useEditorStore.getState().setLayerPosition(layer.id, axis, value);
  const setRotation = (degrees: number) => useEditorStore.getState().setLayerRotation(layer.id, normalizedDegrees(degrees) * Math.PI / 180);
  const setScale = (percent: number) => {
    const ratio = percent * original.w / (100 * size.w);
    sizeLayer(layer.id, { w: size.w * ratio, h: size.h * ratio });
  };
  const scaleMin = Math.max(1, size.w / size.h) * 100 / original.w;
  const focus = () => { source.current = useEditorStore.getState().document; };
  const common = { disabled, disabledTooltip: disabledReason ?? undefined, onFocus: focus };
  const text = (field: string) => ({ ...invalid(field), onRefuseText: () => refuse(field, copy.notNumber) });
  // The Inspector's names reset like an adjustment row's. The double-click leaves its field focused, so the document is
  // read again after the reset; otherwise the next figure typed there would be refused as a stale edit.
  const resetTo = (value: number, apply: () => void) => inline ? undefined
    : { value, help: copy.resetHelp, onReset: () => { focus(); guard(apply); focus(); } };
  // A press does not always focus a button first (Safari), so each turn reads the live document itself before the guard.
  const turn = (apply: () => void) => () => { focus(); guard(apply); };
  const turns = [
    { ...copy.rotateLeft, Icon: RotateCcw, run: turn(() => useEditorStore.getState().rotateLayerByDegrees(layer.id, -90)) },
    { ...copy.rotateRight, Icon: RotateCw, run: turn(() => useEditorStore.getState().rotateLayerByDegrees(layer.id, 90)) },
    { ...copy.flipHorizontal, Icon: FlipHorizontal, run: turn(() => useEditorStore.getState().flipLayer(layer.id, 'horizontal')) },
    { ...copy.flipVertical, Icon: FlipVertical, run: turn(() => useEditorStore.getState().flipLayer(layer.id, 'vertical')) },
  ];
  const cornerFields = (
    <div className="space-y-2">
      {layer.quad && !inline ? <p className="text-[11px] text-secondary">{copy.perspectiveActive}</p> : null}
      {corners.map((corner, index) => (
        <div className="space-y-1" key={index}>
          <div className="text-[11px] text-secondary">{copy.corners[index]}</div>
          <div className="grid grid-cols-2 gap-2">
            {(['x', 'y'] as const).map((axis) => {
              const cornerField = 'corner-' + index + '-' + axis;
              return (
                <LayerTransformNumberInput
                  {...common}
                  {...text(cornerField)}
                  aria-label={copy.corners[index] + ' ' + axis.toUpperCase()}
                  key={axis}
                  label={axis.toUpperCase()}
                  math
                  unit="px"
                  onCommit={(value) => guard(() => {
                    const nextPoint = { ...corner, [axis]: value };
                    const nextCorners: typeof corners = [...corners];
                    nextCorners[index] = nextPoint;
                    if (!layerWithContentCorners(layer, nextCorners)) {
                      refuse(cornerField, copy.invalidCorner);
                      return;
                    }
                    useEditorStore.getState().setLayerCorner(layer.id, index, nextPoint);
                  })}
                  value={corner[axis]}
                />
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
  return (
    <div className={inline ? 'flex shrink-0 items-center gap-2 max-[1180px]:gap-1' : 'space-y-2'}>
      {disabledReason && !inline ? <p className="text-[11px] text-secondary">{disabledReason}</p> : null}
      {showPosition ? <div className={INSPECTOR_PAIR_CLASS}>
        {(['x', 'y'] as const).map((axis) => [
          axis === 'y' ? <span aria-hidden="true" key="gap" /> : null,
          <LayerTransformNumberInput
            {...common}
            {...text(axis)}
            aria-label={axis === 'x' ? copy.x : copy.y}
            key={axis}
            label={axis.toUpperCase()}
            math
            unit="px"
            onCommit={(value) => guard(() => setPosition(axis, value))}
            reset={resetTo(0, () => setPosition(axis, 0))}
            value={position[axis]}
          />,
        ])}
      </div> : null}
      {inline ? <div aria-label={copy.turnGroup} className="flex items-center" role="group">
        {turns.map(({ label, tooltip, Icon, run }) => (
          <TooltipIconButton disabled={disabled} key={label} label={label} onClick={run} side="bottom" size="sm" tooltip={disabledReason ?? tooltip}>
            <Icon aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
        ))}
      </div> : null}
      <div className={inline ? INLINE_SIZE_CLASS : INSPECTOR_PAIR_CLASS}>
        {(['w', 'h'] as const).map((axis) => {
          const min = axisMin(axis);
          return [
            axis === 'h' ? (
              <TooltipIconButton
                active={linked}
                activeMarkOutside
                className="h-7 w-6"
                key="link"
                label={copy.linked}
                onClick={() => setLinked((value) => !value)}
                side="bottom"
                size="sm"
                tooltip={KEEP_PROPORTIONS}
              >
                {linked ? <Link2 aria-hidden="true" className="h-3.5 w-3.5" /> : <Unlink2 aria-hidden="true" className="h-3.5 w-3.5" />}
              </TooltipIconButton>
            ) : null,
            <LayerTransformNumberInput
              {...common}
              {...text(axis)}
              aria-label={axis === 'w' ? copy.width : copy.height}
              key={axis}
              label={axis === 'w' ? 'W' : 'H'}
              math
              // Keep DOM min at integer 1 so label scrubbing stays on whole pixels; applySize() enforces the linked companion floor.
              min={1}
              onCommit={(value) => guard(() => applySize(axis, value))}
              reset={resetTo(original[axis], () => applySize(axis, original[axis]))}
              onRefuseMin={() => refuse(axis, copy.belowMin(axis === 'w' ? copy.widthName : copy.heightName, Math.ceil(min * 10) / 10, 'px'))}
              tooltip={axis === 'w' ? copy.widthPixels : copy.heightPixels}
              unit="px"
              value={size[axis]}
            />,
          ];
        })}
        {inline ? null : <>
          <LayerTransformNumberInput
            {...common}
            {...text('angle')}
            aria-label={copy.angle}
            label="Angle"
            math
            onCommit={(value) => guard(() => setRotation(value))}
            reset={resetTo(0, () => setRotation(0))}
            unit="°"
            value={normalizedDegrees(layer.rotation * 180 / Math.PI)}
          />
          <span aria-hidden="true" />
        </>}
        <LayerTransformNumberInput
          {...common}
          {...text('scale')}
          aria-label={copy.scalePercent}
          label={copy.scale}
          math
          min={scaleMin}
          onRefuseMin={() => refuse('scale', copy.belowMin(copy.scaleName, Math.ceil(scaleMin * 10) / 10, '%'))}
          onCommit={(value) => guard(() => setScale(value))}
          reset={resetTo(100, () => setScale(100))}
          tooltip={copy.scalePercentHint}
          unit="%"
          value={size.w / original.w * 100} // eslint-disable-line display/rounded-percent -- the field rounds what it shows
        />
      </div>
      {layer.quad || mode !== 'scale' ? inline ? <Popover.Root>
        <Popover.Trigger className="btn btn-quiet focus-ring mo-press h-7 shrink-0 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover">{copy.cornerDisclosure}</Popover.Trigger>
        <Popover.Portal>
          <Popover.Content aria-label={copy.cornerDisclosure} collisionPadding={POPOVER_COLLISION_PADDING} className="z-dialog max-h-[var(--radix-popover-content-available-height)] w-[270px] max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain rounded-floating border border-hairline bg-elevated p-3 text-primary shadow-floating data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in" sideOffset={6}>
            <div aria-hidden="true" className={DIALOG_SECTION_LABEL_CLASS + ' mb-2'}>{copy.cornerDisclosure}</div>
            {cornerFields}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root> : <details className="text-[11px] text-secondary">
        <summary className="focus-ring cursor-pointer">{copy.cornerDisclosure}</summary>
        <div className="mt-2">{cornerFields}</div>
      </details> : null}
      <p
        aria-atomic="true"
        aria-live="polite"
        className={refusal ? 'text-[11px] text-ai-error-raised' + (inline ? INLINE_NOTE_CLASS : '') : 'sr-only'}
        id={reasonId}
        role="status"
      >{refusal}</p>
    </div>
  );
}
