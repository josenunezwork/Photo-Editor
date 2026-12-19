import type { SeriesTargetColorIntentV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { DraftNumberInput } from '@/ui/primitives/DraftNumberInput';
import { Select } from '@/ui/primitives/Select';
import { useId, useRef, useState } from 'react';
import type { CreativeSeriesGroupV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { SERIES_COPY as COPY, seriesTargetLabel } from './seriesCopy';
import type { SeriesTargetView } from './seriesView';

const CONTROL = 'btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 min-w-0 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium leading-4 text-primary hover:bg-button-fill-hover';
type NeutralIntent = Extract<SeriesTargetColorIntentV1, { kind: 'neutral-patch' }>;
type Rect = NeutralIntent['rect'];
const NO_GROUP = '__no-group__';
export interface SeriesNeutralAreaProps {
  readonly patch: NeutralIntent;
  readonly sourceUrl: string | null;
  readonly width: number;
  readonly height: number;
  readonly reliableSamples: number | null;
  readonly confirmed: boolean;
  readonly disabled: boolean;
  readonly onChange: (patch: NeutralIntent) => void;
  readonly onConfirm: (confirmed: boolean) => void;
  readonly onAccept: () => void;
  readonly onCancel?: () => void;
}

/** Coordinates and head identity remain controlled by CP14. Zoom is presentation only. */
export function SeriesNeutralAreaPicker(props: SeriesNeutralAreaProps) {
  const id = useId();
  const [zoom, setZoom] = useState(1);
  const [areaNotice, setAreaNotice] = useState<string | null>(null);
  const drag = useRef<Readonly<{ pointerId: number; source: string; x: number; y: number }> | null>(null);
  const { patch, width, height } = props;
  const geometry = Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0;
  const validRect = Object.values(patch.rect).every(Number.isSafeInteger) && patch.rect.x >= 0 && patch.rect.y >= 0
    && patch.rect.width > 0 && patch.rect.height > 0 && patch.rect.x + patch.rect.width <= width && patch.rect.y + patch.rect.height <= height;
  const editable = geometry && !props.disabled && !!props.sourceUrl;
  const source = `${patch.sourceHead.documentRefId}:${patch.sourceHead.headTileDocumentId}:${patch.sourceHead.headRevisionAtAdd}:${patch.sourceHead.versionCount}:${patch.sourceDigest}`;
  const change = (rect: Rect) => {
    if (!editable) return;
    const x = Math.min(width - 1, Math.max(0, Math.round(rect.x)));
    const y = Math.min(height - 1, Math.max(0, Math.round(rect.y)));
    setAreaNotice(null);
    props.onConfirm(false);
    props.onChange({ ...patch, rect: { x, y, width: Math.max(1, Math.min(width - x, Math.round(rect.width))), height: Math.max(1, Math.min(height - y, Math.round(rect.height))) } });
  };
  const enough = props.reliableSamples !== null && props.reliableSamples >= 256;
  return <section aria-labelledby={id} className="grid min-w-0 gap-3 rounded bg-panel-raised p-3">
    <h4 id={id} className="text-[12px] font-medium text-primary">{COPY.neutral}</h4>
    <p id={`${id}-help`} className="text-[12px] text-secondary">{COPY.neutralInstruction}</p>
    {props.sourceUrl && geometry ? <div className="max-h-80 overflow-auto rounded-[6px] bg-input">
      <svg viewBox={`0 0 ${width} ${height}`} width={`${zoom * 100}%`} style={{ minWidth: `${zoom * 100}%`, height: 'auto', aspectRatio: `${width} / ${height}`, touchAction: 'none' }}
        role="img" tabIndex={editable ? 0 : -1} aria-label={COPY.neutralArea} aria-describedby={`${id}-help`}
        className="focus-ring block select-none"
        onKeyDown={event => {
          if (!editable || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
          event.preventDefault(); event.stopPropagation();
          const dx = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
          const dy = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
          change(event.shiftKey ? { ...patch.rect, width: patch.rect.width + dx, height: patch.rect.height + dy }
            : { ...patch.rect, x: patch.rect.x + dx, y: patch.rect.y + dy });
        }}
        onPointerDown={event => {
          if (!editable || event.button !== 0) return;
          event.preventDefault(); event.stopPropagation();
          const bounds = event.currentTarget.getBoundingClientRect();
          if (!bounds.width || !bounds.height) return;
          const x = Math.max(0, Math.min(width - 1, Math.floor((event.clientX - bounds.left) * width / bounds.width)));
          const y = Math.max(0, Math.min(height - 1, Math.floor((event.clientY - bounds.top) * height / bounds.height)));
          const handle = event.target instanceof Element ? event.target.getAttribute('data-neutral-handle') : null;
          const anchorX = handle ? patch.rect.x + (handle.includes('left') ? patch.rect.width - 1 : 0) : x;
          const anchorY = handle ? patch.rect.y + (handle.includes('top') ? patch.rect.height - 1 : 0) : y;
          drag.current = { pointerId: event.pointerId, source, x: anchorX, y: anchorY };
          event.currentTarget.setPointerCapture(event.pointerId); event.currentTarget.focus();
          if (!handle) change({ x, y, width: 1, height: 1 });
        }}
        onPointerMove={event => {
          const start = drag.current;
          if (!start || start.pointerId !== event.pointerId || start.source !== source) return;
          event.preventDefault(); event.stopPropagation();
          const bounds = event.currentTarget.getBoundingClientRect();
          if (!bounds.width || !bounds.height) return;
          const x = Math.max(0, Math.min(width - 1, Math.floor((event.clientX - bounds.left) * width / bounds.width)));
          const y = Math.max(0, Math.min(height - 1, Math.floor((event.clientY - bounds.top) * height / bounds.height)));
          change({ x: Math.min(x, start.x), y: Math.min(y, start.y), width: Math.abs(x - start.x) + 1, height: Math.abs(y - start.y) + 1 });
        }}
        onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
        onLostPointerCapture={() => { drag.current = null; }}>
        <image href={props.sourceUrl} x="0" y="0" width={width} height={height} />
        <rect x={patch.rect.x} y={patch.rect.y} width={patch.rect.width} height={patch.rect.height}
          fill="var(--accent-veil)" stroke="var(--accent-hover)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        {editable ? (['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const).map(corner => <g key={corner}>
          <circle data-neutral-handle={corner} cx={patch.rect.x + (corner.includes('right') ? patch.rect.width : 0)}
            cy={patch.rect.y + (corner.includes('bottom') ? patch.rect.height : 0)} r={Math.max(1, Math.min(width, height) / 60)}
            fill="transparent" stroke="transparent" strokeWidth="44" vectorEffect="non-scaling-stroke" pointerEvents="all" />
          <circle cx={patch.rect.x + (corner.includes('right') ? patch.rect.width : 0)}
            cy={patch.rect.y + (corner.includes('bottom') ? patch.rect.height : 0)} r={Math.max(1, Math.min(width, height) / 60)}
            fill="var(--bg-panel)" stroke="var(--accent-hover)" strokeWidth="2" vectorEffect="non-scaling-stroke" pointerEvents="none" />
        </g>) : null}
      </svg>
    </div> : <p className="text-[12px] text-secondary">{COPY.neutralUnavailable}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={CONTROL} disabled={!geometry || zoom <= 1} onClick={() => setZoom(value => Math.max(1, value - 1))}>{COPY.zoomOut}</button>
      <button type="button" className={CONTROL} disabled={!geometry || zoom >= 4} onClick={() => setZoom(value => Math.min(4, value + 1))}>{COPY.zoomIn}</button>
    </div>
    <details className="space-y-2"><summary className="focus-ring -mx-1.5 min-h-7 [@media(pointer:coarse)]:min-h-11 cursor-pointer rounded px-1.5 py-1 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary">{COPY.neutralDetails}</summary>
      <div className="grid grid-cols-2 gap-2">{(['x', 'y', 'width', 'height'] as const).map(key => <DraftNumberInput key={key} label={COPY[key]}
        value={patch.rect[key]} disabled={!editable} step={1} min={key === 'x' || key === 'y' ? 0 : 1}
        max={{ x: width - 1, y: height - 1, width: width - patch.rect.x, height: height - patch.rect.y }[key]}
        onClamp={(typed, committed) => setAreaNotice(clampNoticeText(COPY[key], typed, committed, 'px'))}
        onCommit={value => change({ ...patch.rect, [key]: value })} />)}</div>
      <ClampNotice text={areaNotice} />
    </details>
    {!enough ? <p className="text-[12px] text-secondary">{COPY.neutralInsufficient}</p> : null}
    <Checkbox rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11" label={COPY.neutralConfirm} checked={props.confirmed} disabled={!editable} onChange={event => props.onConfirm(event.target.checked)} />
    {props.onCancel ? <button type="button" className={CONTROL} onClick={props.onCancel}>{COPY.closeSourcePreview}</button> : null}
    <button type="button" className={CONTROL} disabled={!editable || !validRect || !props.confirmed || !enough}
      onClick={() => { if (editable && validRect && props.confirmed && enough) props.onAccept(); }}>{COPY.neutralAccept}</button>
  </section>;
}

export interface SeriesGroupReviewProps {
  readonly groups: readonly CreativeSeriesGroupV1[];
  readonly groupNames: Readonly<Record<string, string>>;
  readonly targets: readonly SeriesTargetView[];
  readonly confirmedGroupIds: readonly string[];
  readonly disabled: boolean;
  readonly onMove: (documentRefId: string, groupId: string) => void;
  readonly onUseExample: (documentRefId: string, groupId: string) => void;
  readonly onExclude: (documentRefId: string, excluded: boolean) => void;
  readonly onPreserveMood: (documentRefId: string, preserve: boolean) => void;
  readonly onConfirmGroup: (groupId: string, confirmed: boolean) => void;
  readonly onChooseNeutral: (documentRefId: string) => void;
  readonly neutralArea?: SeriesNeutralAreaProps;
  readonly canChooseNeutral?: boolean;
  readonly canPreserveMood?: boolean;
}
export function SeriesGroupReview(props: SeriesGroupReviewProps) {
  const id = useId();
  return <section aria-labelledby={id} className="grid min-w-0 gap-3 text-[12px] text-primary">
    <h3 id={id} className="font-medium">{COPY.group}</h3><p className="text-secondary">{COPY.groupExplanation}</p>
    {props.groups.map(group => <fieldset key={group.id} className="grid min-w-0 gap-2 rounded bg-panel-raised p-3" disabled={props.disabled}>
      <legend className="float-left w-full break-words font-medium">{props.groupNames[group.id] ?? group.id}</legend>
      <p className="break-words text-secondary">{COPY.example}: {props.targets.find(target => target.documentRefId === group.anchorRefId)?.name ?? group.anchorRefId}</p>
      <Checkbox rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11" label={COPY.groupConfirm}
        checked={props.confirmedGroupIds.includes(group.id)} onChange={event => props.onConfirmGroup(group.id, event.target.checked)} />
    </fieldset>)}
    {props.targets.map(target => <fieldset key={target.documentRefId} disabled={props.disabled} className="grid min-w-0 gap-2 rounded bg-panel-raised p-3">
      <legend className="float-left w-full break-words font-medium">{target.name}</legend>
      {target.changeSummary ? <p className="text-secondary">{target.changeSummary}</p> : null}
      <div className="grid gap-1">{COPY.move}
        <Select className="[@media(pointer:coarse)]:min-h-11" label={seriesTargetLabel(COPY.move, target.name)} value={target.groupId ?? NO_GROUP}
          onChange={value => { if (value !== NO_GROUP) props.onMove(target.documentRefId, value); }}
          options={[...(!target.groupId ? [{ value: NO_GROUP, label: COPY.group, disabled: true }] : []),
            ...props.groups.map(group => ({ value: group.id, label: props.groupNames[group.id] ?? group.id }))]} />
      </div>
      <Checkbox rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11" label={COPY.preserveMood} checked={target.preserveColorMood} disabled={props.canPreserveMood === false}
        onChange={event => props.onPreserveMood(target.documentRefId, event.target.checked)} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={CONTROL} disabled={!target.groupId || target.status === 'unavailable'}
          onClick={() => { if (target.groupId) props.onUseExample(target.documentRefId, target.groupId); }}>{COPY.useExample}</button>
        <button type="button" className={CONTROL} onClick={() => props.onExclude(target.documentRefId, target.status !== 'excluded')}>
          {target.status === 'excluded' ? COPY.include : COPY.exclude}</button>
        <button type="button" className={CONTROL} disabled={props.canChooseNeutral === false || target.status === 'unavailable'} onClick={() => props.onChooseNeutral(target.documentRefId)}>{COPY.neutral}</button>
      </div>
    </fieldset>)}
    {props.neutralArea ? <SeriesNeutralAreaPicker {...props.neutralArea} disabled={props.disabled || props.neutralArea.disabled} /> : null}
  </section>;
}
