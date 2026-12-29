import { useEffect, useId, useRef, useState } from 'react';
import { FlipHorizontal, FlipVertical, Link2, RotateCcw, RotateCw, Unlink2 } from 'lucide-react';

import {
  frameAngle, frameCenter, framePosition, frameSize, frameSizeMap, layerSetFrame, rotationMap, translationMap, type LayerSetMap, type LayerSetTarget,
} from '@/lib/layer/layerSetTransform';
import { layerSetFixedReason } from '@/lib/shell/layerSetFixedReason';
import { transformGeometryCopy as copy } from '@/lib/shell/transformGeometryCopy';
import { useEditorStore } from '@/state/editorStore';
import { commitLayerSetMap, flipLayerSet, rotateLayerSet } from '@/state/layerSetTransform';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TooltipIconButton } from '@/ui/primitives/TooltipIconButton';

import { INLINE_NOTE_CLASS, INSPECTOR_PAIR_CLASS, KEEP_PROPORTIONS, normalizedDegrees, transformEditBlocked } from './LayerTransformFields';
import { LayerTransformNumberInput } from './LayerTransformNumberInput';

const EMPTY_FRAME = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }] as const;

/** The numbers of the one frame around a group or several selected layers; an edit moves all of them together. */
export function LayerSetTransformFields({ target, inline = false }: { target: LayerSetTarget; inline?: boolean }) {
  const [linked, setLinked] = useState(true);
  const [refusal, setRefusal] = useState<{ field: string | null; reason: string }>({ field: null, reason: '' });
  const actions = useCanvasActions();
  const document = useEditorStore((state) => state.document);
  const source = useRef(document);
  const noteId = useId();
  useEffect(() => { setRefusal({ field: null, reason: '' }); }, [document]);

  const frame = layerSetFrame(target);
  const shown = frame ?? EMPTY_FRAME;
  const size = frameSize(shown);
  const position = framePosition(shown);
  const skipped = copy.set.skipped(target.locked, target.hidden);
  const disabledReason = frame ? undefined : layerSetFixedReason(target) ?? copy.set.nothing;
  const refuse = (field: string | null, reason: string) => setRefusal({ field, reason });
  const focus = () => { source.current = useEditorStore.getState().document; };

  const guard = (apply: () => void) => {
    if (useEditorStore.getState().document !== source.current) { refuse(null, copy.layerChanged); return; }
    if (transformEditBlocked(actions)) { refuse(null, copy.finishEditFirst); return; }
    refuse(null, '');
    apply();
  };
  const move = (map: LayerSetMap | null) => { if (map) commitLayerSetMap('Free transform', map); };
  const axisMin = (axis: 'w' | 'h') => {
    const other = axis === 'w' ? 'h' : 'w';
    return linked && size[other] > 0 ? Math.max(1, size[axis] / size[other]) : 1;
  };
  const refuseMin = (axis: 'w' | 'h') => refuse(axis,
    copy.belowMin(axis === 'w' ? copy.widthName : copy.heightName, Math.ceil(axisMin(axis) * 10) / 10, 'px'));
  const applySize = (axis: 'w' | 'h', value: number) => {
    if (value < axisMin(axis)) { refuseMin(axis); return; }
    const other = axis === 'w' ? 'h' : 'w';
    const companion = linked ? Math.max(1, size[other] * value / size[axis]) : size[other];
    move(frameSizeMap(shown, axis === 'w' ? value : companion, axis === 'h' ? value : companion, inline ? 'middle' : 'position'));
  };
  const field = (name: string) => ({
    disabled: !frame,
    disabledTooltip: disabledReason,
    math: true,
    onFocus: focus,
    onRefuseText: () => refuse(name, copy.notNumber),
    ...(refusal.field === name && refusal.reason ? { 'aria-invalid': true as const, 'aria-describedby': noteId } : {}),
  });
  // A press does not always focus a button first (Safari), so each turn reads the live document itself.
  const turn = (apply: () => void) => () => { focus(); guard(apply); };
  const turns = [
    { ...copy.set.rotateLeft, Icon: RotateCcw, run: turn(() => rotateLayerSet(-90)) },
    { ...copy.set.rotateRight, Icon: RotateCw, run: turn(() => rotateLayerSet(90)) },
    { ...copy.set.flipHorizontal, Icon: FlipHorizontal, run: turn(() => flipLayerSet('horizontal')) },
    { ...copy.set.flipVertical, Icon: FlipVertical, run: turn(() => flipLayerSet('vertical')) },
  ];

  const positions = (['x', 'y'] as const).map((axis) => (
    <LayerTransformNumberInput
      {...field(axis)}
      aria-label={copy.set[axis]}
      key={axis}
      label={axis.toUpperCase()}
      onCommit={(value) => guard(() => move(axis === 'x' ? translationMap(value - position.x, 0) : translationMap(0, value - position.y)))}
      unit="px"
      value={position[axis]}
    />
  ));
  const sizes = (['w', 'h'] as const).map((axis) => (
    <LayerTransformNumberInput
      {...field(axis)}
      aria-label={axis === 'w' ? copy.set.width : copy.set.height}
      key={axis}
      label={axis.toUpperCase()}
      min={1}
      onCommit={(value) => guard(() => applySize(axis, value))}
      onRefuseMin={() => refuseMin(axis)}
      tooltip={axis === 'w' ? copy.set.widthPixels : copy.set.heightPixels}
      unit="px"
      value={size[axis]}
    />
  ));
  const link = (
    <TooltipIconButton
      active={linked}
      activeMarkOutside
      className="h-7 w-6"
      label={copy.linked}
      onClick={() => setLinked((value) => !value)}
      side="bottom"
      size="sm"
      tooltip={KEEP_PROPORTIONS}
    >
      {linked ? <Link2 aria-hidden="true" className="h-3.5 w-3.5" /> : <Unlink2 aria-hidden="true" className="h-3.5 w-3.5" />}
    </TooltipIconButton>
  );
  const angle = (
    <LayerTransformNumberInput
      {...field('angle')}
      aria-label={copy.set.angle}
      label="Angle"
      onCommit={(value) => guard(() => move(rotationMap(frameCenter(shown), normalizedDegrees(value) * Math.PI / 180 - frameAngle(shown))))}
      unit="°"
      value={normalizedDegrees(frameAngle(shown) * 180 / Math.PI)}
    />
  );
  const turnButtons = (
    <div aria-label={copy.turnGroup} className="flex items-center" role="group">
      {turns.map(({ label, tooltip, Icon, run }) => (
        <TooltipIconButton disabled={!frame} key={label} label={label} onClick={run} side="bottom" size="sm" tooltip={disabledReason ?? tooltip}>
          <Icon aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
      ))}
    </div>
  );
  const note = refusal.reason || disabledReason || skipped;
  const noteLine = (
    <p aria-atomic="true" className={`text-[11px] ${refusal.reason ? 'text-ai-error-raised' : 'text-secondary'}${inline ? refusal.reason ? INLINE_NOTE_CLASS : ' whitespace-nowrap' : ''}`} id={noteId} role="status">
      {note}
    </p>
  );

  if (inline) {
    return (
      <div className="flex shrink-0 items-center gap-4">
        <div className="grid w-[184px] grid-cols-2 gap-2">{positions}</div>
        <div className="w-[104px]">{angle}</div>
        {turnButtons}
        <div className="grid w-[216px] grid-cols-[minmax(0,1fr)_24px_minmax(0,1fr)] items-center gap-x-1">{sizes[0]}{link}{sizes[1]}</div>
        {noteLine}
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <div className={INSPECTOR_PAIR_CLASS}>
        {positions[0]}<span aria-hidden="true" />{positions[1]}
        {sizes[0]}{link}{sizes[1]}
        {angle}<span aria-hidden="true" />{turnButtons}
      </div>
      {noteLine}
    </div>
  );
}
