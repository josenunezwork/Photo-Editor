import { useRef } from 'react';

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
import { NumberInput, ScrubValue, Select, Slider } from '@/ui/primitives';
import { CurvesWidget, LevelsWidget, formatNumber } from './ToneWidgets';
import { GradientRampWidget } from './GradientRampWidget';

const BALANCE_RANGES = ['Shadows', 'Midtones', 'Highlights'];

interface ParamControlProps {
  begin: () => void;
  cancel?: () => void;
  commit: () => void;
  histogram: HistogramData | null;
  node: AdjustmentNode;
  preview: (paramName: string, value: AdjustmentParamValue) => void;
  setParam: (paramName: string, value: AdjustmentParamValue) => void;
  spec: ParamSpec;
}

export function ParamControl({ begin, cancel, commit, histogram, node, preview, setParam, spec }: ParamControlProps) {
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
      <label className="flex h-8 items-center justify-between rounded border border-border bg-canvas px-2 text-[12px] text-secondary">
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
        <label className="flex h-8 cursor-pointer items-center gap-2 rounded border border-border bg-canvas px-2">
          <input
            aria-label={spec.label}
            className="h-5 w-7 cursor-pointer rounded border border-border bg-transparent p-0"
            onChange={(event) => setParam(spec.name, event.currentTarget.value)}
            type="color"
            value={hex}
          />
          <span className="font-mono text-[11px] uppercase text-secondary">{hex}</span>
        </label>
      </div>
    );
  }

  if (spec.kind === 'levels') {
    return <LevelsWidget begin={begin} commit={commit} histogram={histogram} levels={isLevelsMap(value) ? value : defaultLevelsMap()} onPreview={(levels) => preview(spec.name, levels)} onSet={(levels) => setParam(spec.name, levels)} />;
  }

  if (spec.kind === 'curve') {
    return <CurvesWidget begin={begin} commit={commit} curves={isCurveMap(value) ? value : defaultCurveMap()} histogram={histogram} onCancel={cancel} onPreview={(curves) => preview(spec.name, curves)} onSet={(curves) => setParam(spec.name, curves)} />;
  }

  if (spec.kind === 'gradient') {
    return <GradientRampWidget begin={begin} commit={commit} ramp={isGradientRamp(value) ? value : defaultGradientRamp()} onPreview={(ramp) => preview(spec.name, ramp)} onSet={(ramp) => setParam(spec.name, ramp)} />;
  }

  if (Array.isArray(value)) {
    return <ArraySliderControl begin={begin} commit={commit} spec={spec} value={value} onPreview={(next) => preview(spec.name, next)} onSet={(next) => setParam(spec.name, next)} />;
  }

  return (
    <ScalarSliderControl
      begin={begin}
      commit={commit}
      spec={spec}
      value={typeof value === 'number' ? value : typeof spec.defaultValue === 'number' ? spec.defaultValue : 0}
      onPreview={(next) => preview(spec.name, next)}
      onSet={(next) => setParam(spec.name, next)}
    />
  );
}

interface ScalarSliderControlProps {
  begin: () => void;
  commit: () => void;
  spec: Extract<ParamSpec, { kind: 'slider' | 'angle' }>;
  value: number;
  onPreview: (value: number) => void;
  onSet: (value: number) => void;
}

const SLIDER_STEP_KEYS = new Set(['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp']);

/** Start before the first changed value; finish once per drag or held keyboard gesture. */
function ParameterSlider({ begin, commit, spec, value, onPreview, label = spec.label }: Pick<ScalarSliderControlProps, 'begin' | 'commit' | 'spec' | 'value' | 'onPreview'> & { label?: string }) {
  const gesture = useRef({ active: false, keys: new Set<string>() });
  const finish = () => {
    if (!gesture.current.active) return;
    gesture.current.active = false;
    commit();
  };
  const endGesture = () => { gesture.current.keys.clear(); finish(); };
  return <div
    onKeyDownCapture={event => {
      if (!event.defaultPrevented && !event.nativeEvent.isComposing && SLIDER_STEP_KEYS.has(event.key)) gesture.current.keys.add(event.key);
    }}
    onKeyUpCapture={event => {
      if (!SLIDER_STEP_KEYS.has(event.key)) return;
      gesture.current.keys.delete(event.key);
      if (gesture.current.keys.size === 0) finish();
    }}
    onBlurCapture={endGesture}
    onPointerDownCapture={() => { if (gesture.current.keys.size > 0) endGesture(); }}
    onPointerCancelCapture={endGesture}
    onLostPointerCapture={() => { if (gesture.current.keys.size === 0) finish(); }}
  >
    <Slider label={label} max={spec.max} min={spec.min} step={spec.step} value={value}
      onChange={next => {
        if (!gesture.current.active) { begin(); gesture.current.active = true; }
        onPreview(next);
      }}
      onCommit={() => {
        // Radix commits each keydown before its controlled change callback;
        // hold that transaction until keyup/blur, including auto-repeat.
        if (gesture.current.keys.size === 0) finish();
      }} />
  </div>;
}

export function ScalarSliderControl({ begin, commit, spec, value, onPreview, onSet }: ScalarSliderControlProps) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] text-muted">
        <span>{spec.label}</span>
        <ScrubValue
          begin={begin}
          className="-mr-1"
          commit={commit}
          defaultValue={typeof spec.defaultValue === 'number' ? spec.defaultValue : undefined}
          format={formatNumber}
          label={spec.label}
          max={spec.max}
          min={spec.min}
          preview={onPreview}
          step={spec.step}
          suffix={spec.suffix ?? ''}
          value={value}
        />
      </div>
      <div className="grid grid-cols-[1fr_68px] items-center gap-2">
        <ParameterSlider begin={begin} commit={commit} spec={spec} value={value} onPreview={onPreview} />
        <NumberInput
          label=""
          max={spec.max}
          min={spec.min}
          onChange={(event) => onSet(clampFinite(Number(event.currentTarget.value), spec.min, spec.max))}
          step={spec.step}
          value={Number(value.toFixed(3))}
        />
      </div>
    </div>
  );
}

interface ArraySliderControlProps {
  begin: () => void;
  commit: () => void;
  spec: Extract<ParamSpec, { kind: 'slider' | 'angle' }>;
  value: number[];
  onPreview: (value: number[]) => void;
  onSet: (value: number[]) => void;
}

function ArraySliderControl({ begin, commit, spec, value, onPreview, onSet }: ArraySliderControlProps) {
  const labels = value.length === 9 ? SELECTIVE_COLOR_RANGES : value.length === 7 ? HUE_RANGE_LABELS : BALANCE_RANGES;

  return (
    <div className="space-y-2 rounded border border-border bg-canvas p-2">
      <div className="text-[11px] font-medium text-secondary">{spec.label}</div>
      {value.map((entry, index) => {
        const label = labels[index] ?? 'Value ' + (index + 1).toString();
        const update = (next: number, live: boolean) => {
          const copy = [...value];
          copy[index] = clampFinite(next, spec.min, spec.max);

          if (live) {
            onPreview(copy);
          } else {
            onSet(copy);
          }
        };

        const entryDefault = Array.isArray(spec.defaultValue) && typeof spec.defaultValue[index] === 'number'
          ? (spec.defaultValue[index] as number)
          : undefined;

        return (
          <div className="space-y-1" key={label}>
            <div className="flex justify-between text-[10px] text-muted">
              <span>{label}</span>
              <ScrubValue
                begin={begin}
                commit={commit}
                defaultValue={entryDefault}
                format={formatNumber}
                label={label}
                max={spec.max}
                min={spec.min}
                preview={(next) => update(next, true)}
                step={spec.step}
                value={entry}
              />
            </div>
            <div className="grid grid-cols-[1fr_62px] items-center gap-2">
              <ParameterSlider begin={begin} commit={commit} spec={spec} value={entry} label={spec.label + ' ' + label} onPreview={next => update(next, true)} />
              <input
                className="focus-ring numeric h-7 rounded border border-control-border bg-input px-1.5 text-right text-[11px] text-primary"
                max={spec.max}
                min={spec.min}
                onChange={(event) => update(Number(event.currentTarget.value), false)}
                step={spec.step}
                type="number"
                value={Number(entry.toFixed(3))}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
