import { CircleHelp, Pipette, RotateCcw } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';

import { CHANNEL_LABELS } from '@/engine/ops/registry';
import { bakeCurve, evaluateNormalizedCurve } from '@/engine/ops/curveMath';
import type {
  CurveChannel,
  CurveControlPoint,
  CurveMap,
  LevelsChannel,
  LevelsMap,
} from '@/model/AdjustmentNode';
import { clampFinite } from '@/lib/mathUtils';
import type { HistogramData } from '@/model/Histogram';
import { Checkbox, Select, ToggleGroup, Tooltip } from '@/ui/primitives';
import { EffectDraftSlider, EffectNumberInput } from './ParameterSliderControls';
import { TooltipButton } from './inspectorPrimitives';
import {
  CURVE_EDIT_COPY,
  CURVE_PRESETS,
  CURVE_ENDPOINT_DELETE_LABEL,
  CURVE_ENDPOINT_DELETE_TOOLTIP,
  CURVE_POINT_DELETE_LABEL,
  CURVE_POINT_DELETE_TOOLTIP,
  curvePointCount,
  curvePointLabel,
  HISTOGRAM_SOURCE_LABEL,
  HISTOGRAM_SOURCE_TOOLTIP,
} from './toneWidgetsCopy';

import { mapEffectGesture, type EffectGestureFactory } from './useEffectDraftGesture';
import { AdjustmentDisclosure, ADJUSTMENT_DISCLOSURE_COPY } from './AdjustmentDisclosure';
import { LEVELS_INLINE_COPY } from './toneWidgetsCopy';
import { formatToneLevel, storedToneValue, toneLevel, useCurvePointEditing } from './useCurvePointEditing';
import { useCurveInput } from './useCurveInput';
import { CurvePhotoPicker } from './CurvePhotoPicker';

const TONE_CHANNELS: LevelsChannel[] = ['value', 'red', 'green', 'blue', 'alpha'];

interface LevelsWidgetProps {
  createGesture: EffectGestureFactory<LevelsMap>;
  histogram: HistogramData | null;
  levels: LevelsMap;
  onSet: (levels: LevelsMap) => void;
}

export function LevelsWidget({ createGesture, histogram, levels, onSet }: LevelsWidgetProps) {
  const [channel, setChannel] = useState<LevelsChannel>('value');
  const current = levels[channel];

  const field = (name: 'lowInput' | 'gamma' | 'highInput' | 'lowOutput' | 'highOutput') => {
    const min = name === 'gamma' ? 0.1 : name === 'highInput' ? current.lowInput : name === 'highOutput' ? current.lowOutput : 0;
    const max = name === 'gamma' ? 10 : name === 'lowInput' ? current.highInput : name === 'lowOutput' ? current.highOutput : 1;
    const step = name === 'gamma' ? 0.01 : 0.001;
    const label = LEVELS_INLINE_COPY.fields[name];
    const gesture = mapEffectGesture(createGesture, (next: number) => ({ ...levels, [channel]: { ...current, [name]: clampFinite(next, min, max) } }));
    // Gamma is a ratio; the four endpoints show and accept 0-255 levels. The final clamp above
    // stays in stored 0-1 units, so a rounded on-screen bound can never move a stored endpoint.
    const level = name !== 'gamma';
    const fieldGesture = level ? mapEffectGesture(gesture, storedToneValue) : gesture;
    return <div className="grid grid-cols-[minmax(0,1fr)_4rem] items-end gap-x-2" key={name}>
      <div className="min-w-0">
        <span className="block text-[10px] text-muted">{label}</span>
        <EffectDraftSlider createGesture={gesture} constrain={next => clampFinite(next, min, max)}
          label={label} min={name === 'gamma' ? 0.1 : 0} max={name === 'gamma' ? 10 : 1} step={step} value={current[name]} />
      </div>
      <EffectNumberInput exact createGesture={fieldGesture} label={label + ' value'}
        min={level ? toneLevel(min) : min} max={level ? toneLevel(max) : max} step={level ? 1 : step}
        value={level ? toneLevel(current[name]) : current[name]}
        onSet={next => { const handle = fieldGesture(); if (handle?.preview(next)) handle.commit(); }} />
    </div>;
  };

  return <div className="space-y-2 rounded-floating bg-panel-raised p-2" data-tone-primary="levels">
    <div className="grid grid-cols-[72px_1fr] items-center gap-2">
      <span className="text-[11px] text-muted">{LEVELS_INLINE_COPY.channel}</span>
      <Select label="Levels channel" onChange={next => setChannel(next as LevelsChannel)}
        options={TONE_CHANNELS.map(entry => ({ value: entry, label: CHANNEL_LABELS[entry] }))} value={channel} />
    </div>
    <HistogramGraph channel={channel} histogram={channel === 'alpha' ? null : histogram} />
    <div className="space-y-1" data-levels-fields="true" key={channel}>
      {field('lowInput')}{field('gamma')}{field('highInput')}{field('lowOutput')}{field('highOutput')}
    </div>
    <div className="flex justify-between text-[11px] text-secondary">
      {(['Input', 'Output'] as const).map(label => {
        const low = label === 'Input' ? 'lowInput' : 'lowOutput';
        const high = label === 'Input' ? 'highInput' : 'highOutput';
        const resetLabel = label === 'Input' ? LEVELS_INLINE_COPY.resetInput : LEVELS_INLINE_COPY.resetOutput;
        const atDefault = current[low] === 0 && current[high] === 1;
        return <Tooltip content={resetLabel} key={label}>
          {/* aria-disabled, not disabled: the press that resets the pair would otherwise disable the focused button and drop focus to the page. */}
          <button aria-disabled={atDefault} aria-label={resetLabel} type="button"
            className="focus-ring inline-flex h-6 items-center gap-1 rounded px-1.5 transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-secondary [@media(pointer:coarse)]:h-11"
            data-levels-reset={label.toLowerCase()}
            onClick={() => {
              if (atDefault) return;
              const handle = createGesture();
              if (handle?.preview({ ...levels, [channel]: { ...current, [low]: 0, [high]: 1 } })) handle.commit();
            }}>
            <RotateCcw aria-hidden="true" className="h-3 w-3" />{label}
          </button>
        </Tooltip>;
      })}
    </div>
    <AdjustmentDisclosure id="levels-clipping" title={ADJUSTMENT_DISCLOSURE_COPY.clamps}>
      <div className="grid grid-cols-2 gap-2">
        {(['clampInput', 'clampOutput'] as const).map(name => <Checkbox checked={current[name]} key={name} label={LEVELS_INLINE_COPY[name]}
          onChange={event => onSet({ ...levels, [channel]: { ...current, [name]: event.currentTarget.checked } })}
          rowClassName="min-h-8 [@media(pointer:coarse)]:min-h-11" />)}
      </div>
    </AdjustmentDisclosure>
  </div>;
}

const CURVE_GHOST_BUTTON_CLASS = 'focus-ring h-7 whitespace-nowrap rounded bg-control-fill px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover [@media(pointer:coarse)]:h-11';

interface CurvesWidgetProps {
  nodeId?: string;
  createGesture: EffectGestureFactory<CurveMap>;
  curves: CurveMap;
  histogram: HistogramData | null;
}

export function CurvesWidget({ createGesture, curves, histogram, nodeId }: CurvesWidgetProps) {
  const input = useCurveInput(nodeId);
  const [picking, setPicking] = useState(false);
  const pickerAvailable = Boolean(input.sample && input.layer);
  const pickerUnavailableLabel = `${CURVE_EDIT_COPY.picker} · ${CURVE_EDIT_COPY.pickerUnavailable}`;
  const pickerButton = useRef<HTMLButtonElement | null>(null);
  const editing = useCurvePointEditing(curves, createGesture);
  const { channel, points, selectedIndex, selectedPoint } = editing;
  const svgRef = useRef<SVGSVGElement | null>(null);
  const feedbackId = useId();
  const addedPointerPoint = useRef<string | null>(null);
  const path = curvePath(curves[channel]);
  const graphStroke = graphColorForChannel(channel);
  const atPointLimit = points.length >= 64;
  // Deleting a point unmounts whatever held focus (the point itself, or the point editor row with its Delete
  // button). Once the new points render, focus moves to the deleted point's neighbour, or the graph if it is gone.
  const focusAfterDelete = useRef<string | null>(null);
  useLayoutEffect(() => {
    const target = focusAfterDelete.current;
    if (target === null) return;
    focusAfterDelete.current = null;
    const svg = svgRef.current;
    (svg?.querySelector<SVGCircleElement>(`[data-curve-point-id="${target}"]`) ?? svg)?.focus();
  }, [points]);
  const deleteWithFocus = (id: string | null) => {
    const index = points.findIndex(point => point.id === id);
    const neighbour = points[index + 1] ?? points[index - 1];
    if (index <= 0 || index >= points.length - 1 || !neighbour) return;
    if (editing.deletePoint(id)) focusAfterDelete.current = neighbour.id ?? '';
  };
  const addKeyboardPoint = () => editing.addPoint((currentPoints) => {
    let gapStart = currentPoints[0]!;
    let gapEnd = currentPoints[1]!;
    for (let index = 1; index < currentPoints.length; index += 1) {
      const candidateStart = currentPoints[index - 1]!;
      const candidateEnd = currentPoints[index]!;
      if (candidateEnd.x - candidateStart.x > gapEnd.x - gapStart.x) {
        gapStart = candidateStart;
        gapEnd = candidateEnd;
      }
    }
    const x = (gapStart.x + gapEnd.x) / 2;
    return { x, y: evaluateNormalizedCurve(currentPoints, x) };
  });

  const eventPoint = (event: MouseEvent<SVGSVGElement> | PointerEvent<SVGSVGElement | SVGCircleElement>): CurveControlPoint => {
    const rect = svgRef.current?.getBoundingClientRect();

    if (!rect) {
      return { x: 0, y: 0 };
    }

    return {
      x: (event.clientX - rect.left) / rect.width,
      y: 1 - (event.clientY - rect.top) / rect.height,
    };
  };

  return (
    // Flat: the graph is the one raised surface; Channel and preset share the row above it.
    <div className="space-y-2" data-editor-control-shortcuts="true" onKeyDownCapture={event => {
      if (!(event.target instanceof Element && event.target.closest('[data-curve-photo-picker]'))) editing.editorKeyDown(event);
    }}>
      <div className="space-y-2" data-tone-primary="curves">
      <div className="grid grid-cols-2 gap-2" data-curve-controls-row="true">
        <Select
          label={CURVE_EDIT_COPY.channel}
          onChange={(next) => editing.changeChannel(next as CurveChannel)}
          options={TONE_CHANNELS.map((entry) => ({ value: entry, label: entry === 'value' ? CURVE_EDIT_COPY.rgb : CHANNEL_LABELS[entry] }))}
          value={channel}
        />
        <Select label={CURVE_EDIT_COPY.presets} value="choose"
          options={[{ value: 'choose', label: CURVE_EDIT_COPY.presetPlaceholder, disabled: true }, ...CURVE_PRESETS.map(({ value, label }) => ({ value, label }))]}
          onChange={value => {
            const preset = CURVE_PRESETS.find(entry => entry.value === value);
            if (preset) editing.updatePoints(() => preset.points, null);
          }} />
      </div>
      <div className="relative">
      <svg
        className="block h-[clamp(180px,calc(22.22vh+20px),220px)] w-full touch-none rounded bg-control-fill"
        preserveAspectRatio="none"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          const id = editing.addPointer(eventPoint(event), event.pointerId);
          if (!id) return;
          addedPointerPoint.current = id;
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }}
        onPointerMove={(event) => editing.movePointer(event.pointerId, eventPoint(event))}
        onPointerUp={(event) => {
          const point = eventPoint(event);
          if (point.x < -0.06 || point.x > 1.06 || point.y < -0.06 || point.y > 1.06) editing.removePointer(event.pointerId);
          editing.finishPointer(event.pointerId);
          if (addedPointerPoint.current) {
            svgRef.current?.querySelector<SVGCircleElement>(`[data-curve-point-id="${addedPointerPoint.current}"]`)?.focus();
            addedPointerPoint.current = null;
          }
        }}
        onPointerCancel={(event) => editing.finishPointer(event.pointerId, true)}
        onLostPointerCapture={(event) => editing.finishPointer(event.pointerId)}
        ref={svgRef}
        aria-label={CURVE_EDIT_COPY.editor}
        aria-describedby={feedbackId}
        role="group"
        tabIndex={-1}
        viewBox="0 0 256 178"
      >
        <g aria-label={CURVE_EDIT_COPY.inputHistogram}><HistogramSvg channel={channel} histogram={nodeId ? input.histogram : channel === 'alpha' ? null : histogram} height={178} /></g>
        <path d="M0 178 L256 0" stroke="var(--graph-guide)" strokeDasharray="4 4" />
        {TONE_CHANNELS.filter(entry => entry !== channel).map(entry => (
          <path key={entry} data-curve-reference={entry} d={curvePath(curves[entry])}
            fill="none" stroke={graphColorForChannel(entry)} strokeOpacity="0.3" strokeWidth="1.4" pointerEvents="none" />
        ))}
        <path d={path} fill="none" stroke={graphStroke} strokeLinecap="round" strokeWidth="2.2" />
        {points.map((point, index) => {
          // normalizedPoints always assigns an id; retain a defensive fallback
          // for older in-memory drafts while rendering.
          const pointId = point.id ?? `curve-point-${index.toString()}`;
          return <circle
            className="focus-ring cursor-grab fill-[var(--bg-panel-raised)] focus-visible:stroke-[var(--accent-hover)] focus-visible:stroke-[3px] active:cursor-grabbing"
            data-curve-point-id={pointId}
            cx={point.x * 256}
            cy={(1 - point.y) * 178}
            key={pointId}
            onPointerDown={(event) => {
              if (event.button !== 0 || !editing.startPointer(pointId, event.pointerId)) return;
              event.currentTarget.focus();
              // Capture is optional in embedded SVG implementations; the graph
              // still receives movement and normal completion when available.
              event.currentTarget.setPointerCapture?.(event.pointerId);
              event.stopPropagation();
            }}
            onKeyDown={(event) => {
              if ((event.key === 'Delete' || event.key === 'Backspace') && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                event.preventDefault();
                deleteWithFocus(pointId);
                return;
              }
              editing.pointKeyDown(event, pointId);
            }}
            onKeyUp={editing.pointKeyUp}
            onBlur={() => editing.finishPoint(pointId)}
            onClick={() => editing.selectPoint(pointId)}
            onFocus={() => editing.selectPoint(pointId)}
            onDoubleClick={(event) => {
              event.stopPropagation();
              deleteWithFocus(pointId);
            }}
            aria-label={curvePointLabel(index, formatToneLevel(point.x), formatToneLevel(point.y))}
            aria-description={CURVE_EDIT_COPY.pointHelp}
            role="button"
            r={pointId === selectedPoint?.id ? 6 : 5}
            stroke={graphStroke}
            strokeWidth="2"
            tabIndex={0}
          />;
        })}
      </svg>
      {/* aria-disabled, not disabled, as Add point: text, shape and fill layers (and a layer still loading)
          have no sample to pick from, and a disabled button could not be focused to learn why. */}
      <Tooltip content={pickerAvailable ? CURVE_EDIT_COPY.picker : pickerUnavailableLabel} side="left">
        <button ref={pickerButton} type="button" aria-pressed={picking && pickerAvailable} aria-disabled={!pickerAvailable}
          aria-label={pickerAvailable ? CURVE_EDIT_COPY.picker : pickerUnavailableLabel}
          className={'focus-ring absolute left-1 top-1 grid h-6 w-6 place-items-center rounded transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 '
            + (!pickerAvailable ? 'cursor-not-allowed text-secondary opacity-40' : picking ? 'bg-accent-surface text-primary' : 'text-secondary hover:bg-hover hover:text-primary')}
          data-curve-picker-toggle="true"
          onClick={() => { if (pickerAvailable) setPicking(value => !value); }}><Pipette aria-hidden="true" className="h-3.5 w-3.5" /></button>
      </Tooltip>
      </div>
      </div>
      {picking && input.sample && input.layer ? <CurvePhotoPicker curves={curves} editing={editing}
        layer={input.layer} sample={input.sample} linear={input.layer.effects.find(node => node.id === nodeId)?.params.space === 'linear'}
        onClose={() => { setPicking(false); pickerButton.current?.focus(); }} /> : null}
      <div className="flex items-center gap-1">
        {/* One button in both states, so the press that reaches the limit keeps focus. aria-disabled, not disabled:
            a disabled button takes no focus, so its reason would be unreachable. The limit tooltip opens only at the limit. */}
        <Tooltip content={CURVE_EDIT_COPY.addLimit} open={atPointLimit ? undefined : false} side="top">
          <button aria-disabled={atPointLimit} aria-label={atPointLimit ? `${CURVE_EDIT_COPY.add} · ${CURVE_EDIT_COPY.addLimit}` : undefined}
            className={CURVE_GHOST_BUTTON_CLASS + (atPointLimit ? ' cursor-not-allowed opacity-40' : '')} data-curve-add-point="true"
            onClick={() => { if (!atPointLimit) addKeyboardPoint(); }} type="button">
            {CURVE_EDIT_COPY.add}
          </button>
        </Tooltip>
        <button
          className={CURVE_GHOST_BUTTON_CLASS}
          onClick={() => editing.updatePoints(identityPoints, null)}
          type="button"
        >
          {CURVE_EDIT_COPY.resetChannel}
        </button>
        <div aria-atomic="true" aria-live="polite" className="numeric min-w-0 flex-1 text-right text-[11px] text-secondary" role="status">
          {curvePointCount(points.length)}
        </div>
        <Tooltip content={CURVE_EDIT_COPY.help} side="left">
          <button aria-describedby={feedbackId} aria-label={CURVE_EDIT_COPY.helpLabel}
            className="focus-ring grid h-6 w-6 shrink-0 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
            data-curve-help="true" type="button"><CircleHelp aria-hidden="true" className="h-3.5 w-3.5" /></button>
        </Tooltip>
      </div>
      {/* The instructions stay the graph's description; they take space only while there is feedback to show. */}
      <div aria-atomic="true" aria-live="polite" className={editing.feedback ? 'text-[11px] leading-4 text-secondary' : 'sr-only'} id={feedbackId} role="status">
        {editing.feedback || CURVE_EDIT_COPY.help}
      </div>
      {selectedPoint ? (
        <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
          <label className="space-y-1 text-[11px] text-muted">
            <span>{CURVE_EDIT_COPY.input}</span>
            <input
              {...editing.numericProps('x', selectedPoint)}
              aria-label={CURVE_EDIT_COPY.inputLabel}
              aria-describedby={feedbackId}
              className="focus-ring numeric h-7 w-full rounded bg-control-fill px-2 text-[11px] text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover"
              inputMode="decimal"
              maxLength={64}
              type="text"
            />
          </label>
          <label className="space-y-1 text-[11px] text-muted">
            <span>{CURVE_EDIT_COPY.output}</span>
            <input
              {...editing.numericProps('y', selectedPoint)}
              aria-label={CURVE_EDIT_COPY.outputLabel}
              aria-describedby={feedbackId}
              className="focus-ring numeric h-7 w-full rounded bg-control-fill px-2 text-[11px] text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover"
              inputMode="decimal"
              maxLength={64}
              type="text"
            />
          </label>
          <TooltipButton
            className="focus-ring inline-flex h-7 items-center justify-center rounded bg-control-fill px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-control-fill [@media(pointer:coarse)]:h-11"
            disabled={selectedIndex === 0 || selectedIndex === points.length - 1}
            label={selectedIndex === 0 || selectedIndex === points.length - 1 ? CURVE_ENDPOINT_DELETE_LABEL : CURVE_POINT_DELETE_LABEL}
            onClick={() => deleteWithFocus(selectedPoint.id ?? null)}
            tooltip={selectedIndex === 0 || selectedIndex === points.length - 1 ? CURVE_ENDPOINT_DELETE_TOOLTIP : CURVE_POINT_DELETE_TOOLTIP}
          >
            Delete
          </TooltipButton>
        </div>
      ) : null}
    </div>
  );
}

const HISTOGRAM_CHANNEL_ITEMS = [
  { value: 'value', label: 'RGB' },
  { value: 'red', label: 'R' },
  { value: 'green', label: 'G' },
  { value: 'blue', label: 'B' },
];

function graphColorForChannel(channel: CurveChannel | LevelsChannel): string {
  if (channel === 'red') return 'var(--graph-red)';
  if (channel === 'green') return 'var(--graph-green)';
  if (channel === 'blue') return 'var(--graph-blue)';
  return 'var(--graph-neutral)';
}

function graphFillForChannel(channel: CurveChannel | LevelsChannel, percentage: number): string {
  return `color-mix(in srgb, ${graphColorForChannel(channel)} ${percentage}%, transparent)`;
}

export function HistogramStrip({ histogram }: { histogram: HistogramData | null }) {
  const [channel, setChannel] = useState<CurveChannel | LevelsChannel>('value');
  const [logScale, setLogScale] = useState(false);

  return (
    <div className="p-2">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <ToggleGroup
          coarse="floor"
          items={HISTOGRAM_CHANNEL_ITEMS}
          label="Histogram channel"
          onValueChange={(value) => setChannel(value as CurveChannel | LevelsChannel)}
          value={channel}
        />
        <ToggleGroup
          coarse="floor"
          items={[
            { value: 'lin', label: 'Lin', tooltip: 'Linear scale' },
            { value: 'log', label: 'Log', tooltip: 'Log scale — reveals detail hidden under tall spikes' },
          ]}
          label="Histogram scale"
          onValueChange={(value) => setLogScale(value === 'log')}
          value={logScale ? 'log' : 'lin'}
        />
      </div>
      <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-muted">
        {/*
          This cell used to read "Histogram", one line under a disclosure titled "Histogram" — a
          repetition where the measurement's scope belonged. `tabIndex` is what makes the full
          sentence reachable without a pointer: Radix opens the tooltip on focus and describes the
          trigger with it. No `aria-label` here on purpose — a bare span is `role=generic`, where
          ARIA 1.2 prohibits naming, so the browser would discard it and the visible text with it.
        */}
        <Tooltip content={HISTOGRAM_SOURCE_TOOLTIP} side="bottom">
          <span className="focus-ring truncate rounded" tabIndex={0}>{HISTOGRAM_SOURCE_LABEL}</span>
        </Tooltip>
        <span className="numeric">{histogram ? histogram.sampleCount.toLocaleString() + ' samples' : 'No sample'}</span>
      </div>
      <HistogramGraph channel={channel} histogram={histogram} logScale={logScale} solo={channel !== 'value'} />
    </div>
  );
}

function HistogramGraph({
  channel,
  histogram,
  logScale = false,
  solo = false,
}: {
  channel: CurveChannel | LevelsChannel;
  histogram: HistogramData | null;
  logScale?: boolean;
  solo?: boolean;
}) {
  return (
    <svg className="h-14 w-full rounded bg-control-fill" preserveAspectRatio="none" viewBox="0 0 256 56">
      <HistogramSvg channel={channel} height={56} histogram={histogram} logScale={logScale} solo={solo} />
    </svg>
  );
}

function HistogramSvg({
  channel,
  height,
  histogram,
  logScale = false,
  solo = false,
}: {
  channel: CurveChannel | LevelsChannel;
  height: number;
  histogram: HistogramData | null;
  logScale?: boolean;
  solo?: boolean;
}) {
  if (!histogram || histogram.max <= 0) {
    return (
      <>
        <rect fill="color-mix(in srgb, var(--graph-neutral) 4%, transparent)" height={height} width="256" />
        <path d={'M0 ' + height.toString() + ' L256 ' + height.toString()} stroke="var(--graph-guide)" />
      </>
    );
  }

  // Solo mode isolates one channel in its own colour; otherwise show the RGB
  // overlay with the selected channel's line on top (the curve/levels editors).
  if (solo && channel !== 'value') {
    const values = channelHistogram(histogram, channel);
    const color = graphColorForChannel(channel);

    return (
      <>
        <path d={histogramArea(values, histogram.max, height, logScale)} fill={graphFillForChannel(channel, 24)} />
        <path d={histogramLine(values, histogram.max, height, logScale)} fill="none" stroke={color} strokeWidth="1.4" />
      </>
    );
  }

  const main = channelHistogram(histogram, channel);

  return (
    <>
      <path d={histogramArea(histogram.red, histogram.max, height, logScale)} fill={graphFillForChannel('red', 18)} />
      <path d={histogramArea(histogram.green, histogram.max, height, logScale)} fill={graphFillForChannel('green', 14)} />
      <path d={histogramArea(histogram.blue, histogram.max, height, logScale)} fill={graphFillForChannel('blue', 18)} />
      <path d={histogramLine(histogram.red, histogram.max, height, logScale)} fill="none" stroke={graphColorForChannel('red')} strokeWidth="1" />
      <path d={histogramLine(histogram.green, histogram.max, height, logScale)} fill="none" stroke={graphColorForChannel('green')} strokeWidth="1" />
      <path d={histogramLine(histogram.blue, histogram.max, height, logScale)} fill="none" stroke={graphColorForChannel('blue')} strokeWidth="1" />
      <path d={histogramLine(main, histogram.max, height, logScale)} fill="none" stroke={graphColorForChannel(channel)} strokeWidth="1.4" />
    </>
  );
}

function channelHistogram(histogram: HistogramData, channel: CurveChannel | LevelsChannel): Uint32Array {
  if (channel === 'red') return histogram.red;
  if (channel === 'green') return histogram.green;
  if (channel === 'blue') return histogram.blue;
  return histogram.luminance;
}

function histogramNorm(value: number, max: number, log: boolean): number {
  if (max <= 0) {
    return 0;
  }

  return log ? Math.log1p(value) / Math.log1p(max) : value / max;
}

function histogramArea(values: Uint32Array, max: number, height: number, log = false): string {
  const parts = ['M0 ' + height.toString()];

  for (let index = 0; index < values.length; index += 1) {
    const x = (index / (values.length - 1)) * 256;
    const y = height - histogramNorm(values[index] ?? 0, max, log) * height;
    parts.push('L' + x.toFixed(2) + ' ' + y.toFixed(2));
  }

  parts.push('L256 ' + height.toString() + ' Z');
  return parts.join(' ');
}

function histogramLine(values: Uint32Array, max: number, height: number, log = false): string {
  const parts: string[] = [];

  for (let index = 0; index < values.length; index += 1) {
    const x = (index / (values.length - 1)) * 256;
    const y = height - histogramNorm(values[index] ?? 0, max, log) * height;
    parts.push((index === 0 ? 'M' : 'L') + x.toFixed(2) + ' ' + y.toFixed(2));
  }

  return parts.join(' ');
}

function curvePath(points: CurveControlPoint[]): string {
  const lut = bakeCurve(points);
  const parts: string[] = [];

  for (let index = 0; index < lut.length; index += 1) {
    const x = index / (lut.length - 1);
    const y = lut[index]!;
    const command = index === 0 ? 'M' : 'L';
    parts.push(command + (x * 256).toFixed(2) + ' ' + ((1 - y) * 178).toFixed(2));
  }

  return parts.join(' ');
}

function identityPoints(): CurveControlPoint[] {
  return [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ];
}
