import { memo, useState, type CSSProperties } from 'react';
import './colorBalanceTrack.css';
import {
  HUE_RANGE_LABELS,
  SELECTIVE_COLOR_RANGES,
  defaultCurveMap,
  defaultGradientRamp,
  defaultLevelsMap,
  isCurveMap,
  isGradientRamp,
  isLevelsMap,
  type ParamSpec,
} from '@/engine/ops/registry';
import type { AdjustmentNode, AdjustmentParamValue } from '@/model/AdjustmentNode';
import { clampFinite } from '@/lib/mathUtils';
import type { HistogramData } from '@/model/Histogram';
import { ScrubValue, Select } from '@/ui/primitives';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { CurvesWidget, LevelsWidget } from './ToneWidgets';
import { EffectColorInput, GradientRampWidget } from './GradientRampWidget';
import { EffectDraftSlider, EffectNumberInput, EffectParameterLabel, ScalarSliderControl, formatNumber } from './ParameterSliderControls';

import { mapEffectGesture, type EffectGestureFactory } from './useEffectDraftGesture';
import type { OpenEffectColorReview } from './EffectColorReviewLauncher';
import { EFFECT_COLOR_REVIEW_COPY } from './effectColorReviewCopy';
import { BALANCE_RANGE_LABELS } from './rangeAdjustmentCopy';
import { effectParamDisplaySpec } from '@/lib/effect/effectParamLabels';

const BALANCE_TRACKS: Readonly<Record<string, string>> = {
  cyanRed: 'linear-gradient(to right, #00dce5, #777777 50%, #f04444)',
  magentaGreen: 'linear-gradient(to right, #e84bc8, #777777 50%, #38cd65)',
  yellowBlue: 'linear-gradient(to right, #e2ce35, #777777 50%, #4d7bfa)',
};

interface ParamControlProps {
  openColorReview?: OpenEffectColorReview;
  isComposing?: () => boolean;
  createGesture: (paramName: string) => EffectGestureFactory<AdjustmentParamValue>;
  histogram: HistogramData | null;
  node: AdjustmentNode;
  setParam: (paramName: string, value: AdjustmentParamValue) => void;
  spec: ParamSpec;
}

/**
 * A control reads only `node.id` and its own `node.params[spec.name]`, so a drag tick on a
 * sibling parameter (a new node object with one changed value) does not re-render it. Every
 * other prop is compared by identity; callers pass stable callbacks to get the skip.
 */
function sameParamControlProps(previous: ParamControlProps, next: ParamControlProps): boolean {
  return previous.spec === next.spec && previous.histogram === next.histogram
    && previous.createGesture === next.createGesture && previous.setParam === next.setParam
    && previous.openColorReview === next.openColorReview && previous.isComposing === next.isComposing
    && previous.node.id === next.node.id
    && Object.is(previous.node.params[previous.spec.name], next.node.params[next.spec.name]);
}

export const ParamControl = memo(ParamControlView, sameParamControlProps);

function ParamControlView({ createGesture, histogram, node, setParam, spec: registrySpec, openColorReview, isComposing }: ParamControlProps) {
  const spec = effectParamDisplaySpec(node.type, registrySpec);
  const value = node.params[spec.name];

  if (spec.kind === 'choice') {
    return (
      <div className="grid grid-cols-[78px_1fr] items-center gap-2">
        <span className="text-[11px] text-muted">{spec.label}</span>
        <Select label={spec.label} onChange={(next) => setParam(spec.name, next)} options={spec.options} value={typeof value === 'string' ? value : String(spec.defaultValue)} />
      </div>
    );
  }

  if (spec.kind === 'checkbox') {
    return (
      <label className="flex h-8 items-center justify-between rounded border border-border bg-inset px-2 text-[12px] text-secondary">
        <span>{spec.label}</span>
        <input
          checked={typeof value === 'boolean' ? value : Boolean(spec.defaultValue)}
          className="h-4 w-4 accent-[var(--accent)]"
          onChange={(event) => setParam(spec.name, event.currentTarget.checked)}
          type="checkbox"
        />
      </label>
    );
  }

  if (spec.kind === 'color') {
    const hex = typeof value === 'string' ? value : String(spec.defaultValue);
    return (
      <div className="grid grid-cols-[78px_1fr] items-center gap-2">
        <span className="text-[11px] text-muted">{spec.label}</span>
        <div className="min-w-0 space-y-1">
          <label className="flex h-8 cursor-pointer items-center gap-2 rounded border border-border bg-inset px-2">
            <EffectColorInput
              className="h-5 w-7 cursor-pointer rounded border border-border bg-transparent p-0"
              createGesture={createGesture(spec.name)}
              label={spec.label}
              onSet={(next) => setParam(spec.name, next)}
              value={hex}
            />
            <span className="font-mono text-[11px] uppercase text-secondary">{hex}</span>
          </label>
          {openColorReview ? <button aria-label={EFFECT_COLOR_REVIEW_COPY.launchLabel(spec.label)}
            className="focus-ring min-h-9 w-full rounded border border-control bg-input px-2 text-[11px] text-primary transition-colors duration-150 ease-pro hover:bg-hover [@media(pointer:coarse)]:min-h-11"
            onPointerDown={(event) => { if (isComposing?.()) { event.preventDefault(); event.stopPropagation(); } }}
            onKeyDown={(event) => {
              if (isComposing?.() || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
                event.preventDefault(); event.stopPropagation();
              }
            }} onClick={(event) => {
              if (isComposing?.()) return;
              openColorReview(spec.name, new WeakRef(event.currentTarget));
            }} type="button">{EFFECT_COLOR_REVIEW_COPY.launch}</button> : null}
        </div>
      </div>
    );
  }

  if (spec.kind === 'levels') {
    return <LevelsWidget createGesture={createGesture(spec.name)} histogram={histogram} levels={isLevelsMap(value) ? value : defaultLevelsMap()} onSet={(levels) => setParam(spec.name, levels)} />;
  }

  if (spec.kind === 'curve') {
    return <CurvesWidget nodeId={node.id} createGesture={createGesture(spec.name)} curves={isCurveMap(value) ? value : defaultCurveMap()} histogram={histogram} />;
  }

  if (spec.kind === 'gradient') {
    return <GradientRampWidget createGesture={createGesture(spec.name)} ramp={isGradientRamp(value) ? value : defaultGradientRamp()} onSet={(ramp) => setParam(spec.name, ramp)} />;
  }

  if (Array.isArray(value)) {
    return <ArraySliderControl createGesture={createGesture(spec.name)} spec={spec} value={value} onSet={(next) => setParam(spec.name, next)} />;
  }

  return (
    <ScalarSliderControl
      createGesture={createGesture(spec.name)}
      spec={spec}
      value={typeof value === 'number' ? value : typeof spec.defaultValue === 'number' ? spec.defaultValue : 0}
      onSet={(next) => setParam(spec.name, next)}
    />
  );
}

interface ArraySliderControlProps {
  createGesture: EffectGestureFactory<number[]>;
  spec: Extract<ParamSpec, { kind: 'slider' | 'angle' }>;
  value: number[];
  onSet: (value: number[]) => void;
}

function ArraySliderControl({ createGesture, spec, value, onSet }: ArraySliderControlProps) {
  const labels = value.length === 9 ? SELECTIVE_COLOR_RANGES : value.length === 7 ? HUE_RANGE_LABELS : BALANCE_RANGE_LABELS;

  return (
    <div className="space-y-2 rounded border border-border bg-inset p-2">
      <div className="text-[11px] font-medium text-secondary">{spec.label}</div>
      {value.map((_entry, index) => {
        const label = labels[index] ?? 'Value ' + (index + 1).toString();
        return (
          <ArraySliderEntryControl createGesture={createGesture} index={index} key={label}
            label={label} onSet={onSet} spec={spec} value={value} />
        );
      })}
    </div>
  );
}

/** How an entry is shown when its stored range is not the one people read (hue -1..1 shown as degrees). */
export interface ArrayEntryDisplayScale {
  /** Shown value = stored value x scale. */
  scale: number;
  suffix: string;
  /** Step in shown units. */
  step: number;
}

interface ArraySliderEntryControlProps extends ArraySliderControlProps {
  index: number;
  label: string;
  displayLabel?: string;
  scrubLabel?: string;
  displayScale?: ArrayEntryDisplayScale;
}

/** A scaled readout: one decimal at most, so 45 reads "45", not "45.0". */
function formatScaledEntry(value: number): string {
  return String(Math.round(value * 10) / 10 || 0);
}

/** The gesture mapper retains the original array and index for its native token. */
export function ArraySliderEntryControl({ createGesture, displayLabel, displayScale, index, label, onSet, scrubLabel, spec, value }: ArraySliderEntryControlProps) {
  const track = BALANCE_TRACKS[spec.name];
  // Shown values convert back to the stored range before clamping, so the stored op and its
  // History entries never see the display unit.
  const scale = displayScale?.scale ?? 1;
  const stored = (shown: number) => displayScale ? shown / scale : shown;
  const shown = (storedValue: number) => displayScale ? storedValue * scale : storedValue;
  const entry = shown(value[index]!);
  const min = shown(spec.min);
  const max = shown(spec.max);
  const step = displayScale?.step ?? spec.step;
  const suffix = displayScale?.suffix ?? '';
  const format = displayScale ? formatScaledEntry : formatNumber;
  // Why a typed figure became the range's min or max, until the next typed commit.
  const [clampNotice, setClampNotice] = useState(null as string | null);
  const update = (next: number) => {
    setClampNotice(null);
    const copy = [...value];
    copy[index] = clampFinite(stored(next), spec.min, spec.max);
    onSet(copy);
  };
  const entryGesture = mapEffectGesture(createGesture, (next: number) => {
    const copy = [...value];
    copy[index] = clampFinite(stored(next), spec.min, spec.max);
    return copy;
  });
  const storedDefault = Array.isArray(spec.defaultValue) && typeof spec.defaultValue[index] === 'number'
    ? (spec.defaultValue[index] as number)
    : undefined;
  const entryDefault = storedDefault === undefined ? undefined : shown(storedDefault);

  return (
    <div className="space-y-1">
      <div className="flex justify-between text-[10px] text-muted">
        <EffectParameterLabel createGesture={entryGesture} defaultValue={entryDefault} label={displayLabel ?? label} value={entry} />
        <ScrubValue
          createGesture={entryGesture}
          defaultValue={entryDefault}
          format={format}
          label={scrubLabel ?? label}
          max={max}
          min={min}
          pointerOnly
          step={step}
          suffix={displayScale ? suffix : undefined}
          value={entry}
        />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_62px] items-center gap-2">
        <div className={track ? 'color-balance-track relative' : undefined} data-color-balance-axis={track ? spec.name : undefined}
          style={track ? { '--balance-gradient': track } as CSSProperties : undefined}>
          <EffectDraftSlider createGesture={entryGesture} label={spec.label + ' ' + label} max={max} min={min} step={step} value={entry}
            valueText={displayScale ? format(entry) + suffix : undefined} />
          {track ? <span aria-hidden="true" data-balance-neutral="" className="pointer-events-none absolute left-1/2 top-1/2 h-5 w-px -translate-x-1/2 -translate-y-1/2 bg-primary" /> : null}
        </div>
        <EffectNumberInput createGesture={entryGesture} label={spec.label + ' ' + label + ' value'}
          max={max} min={min} onSet={update} step={step} value={entry}
          onClamp={(typed, committed) => setClampNotice(clampNoticeText(spec.label + ' ' + label, typed, committed, suffix))} />
      </div>
      <ClampNotice text={clampNotice} />
    </div>
  );
}
