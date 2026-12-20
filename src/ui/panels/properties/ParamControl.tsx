import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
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
import { Checkbox, ScrubValue, Select } from '@/ui/primitives';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { CurvesWidget, LevelsWidget } from './ToneWidgets';
import { EffectColorInput, GradientRampWidget } from './GradientRampWidget';
import { EffectDraftSlider, EffectNumberInput, EffectParameterLabel, ScalarSliderControl, formatNumber } from './ParameterSliderControls';

import { mapEffectGesture, type EffectGestureFactory } from './useEffectDraftGesture';
import type { OpenEffectColorReview } from './EffectColorReviewLauncher';
import { EFFECT_COLOR_REVIEW_COPY } from './effectColorReviewCopy';
import { BALANCE_RANGE_LABELS } from './rangeAdjustmentCopy';
import { effectParamDisplaySpec } from '@/lib/effect/effectParamLabels';
import { isSeedLocked, setSeedLocked, subscribeSeedLock } from '@/lib/effect/seedLock';
import { AngleDial } from './custom/AngleDial';
import { CHANNEL_MIXER_CELLS, ChannelMixerMatrix, type ChannelMixerCell } from './custom/ChannelMixerMatrix';
import { BipolarBar } from './custom/BipolarBar';
import { FillBar } from './custom/FillBar';
import { HistogramThresholdTrack } from './custom/HistogramThresholdTrack';
import { HueRangeRing } from './custom/HueRangeRing';
import { NotchStepper } from './custom/NotchStepper';
import { PointPad, type PointPadValue } from './custom/PointPad';
import { RadiusGlyph } from './custom/RadiusGlyph';
import { SeedControl } from './custom/SeedControl';
import { SizePairPad, type SizePair } from './custom/SizePairPad';
import { WaveScope } from './custom/WaveScope';
import { WhiteBalancePad, type WhiteBalanceValue } from './custom/WhiteBalancePad';
import { isHueRangeSpec, itemSpecs, planCustomControls, type CustomControlItem } from './custom/customControlRegistry';
import { useCurveInput } from './useCurveInput';
import { WhiteBalancePhotoPicker } from './WhiteBalancePhotoPicker';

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
      <Checkbox
        checked={typeof value === 'boolean' ? value : Boolean(spec.defaultValue)}
        className="w-full"
        label={spec.label}
        onChange={(event) => setParam(spec.name, event.currentTarget.checked)}
        rowClassName="min-h-8 [@media(pointer:coarse)]:min-h-11"
      />
    );
  }

  if (spec.kind === 'color') {
    const hex = typeof value === 'string' ? value : String(spec.defaultValue);
    return (
      <div className="grid grid-cols-[78px_1fr] items-center gap-2">
        <span className="text-[11px] text-muted">{spec.label}</span>
        <div className="min-w-0 space-y-1">
          <div className="flex h-8 items-center gap-2 rounded-floating bg-inset px-2">
            <EffectColorInput
              createGesture={createGesture(spec.name)}
              label={spec.label}
              onSet={(next) => setParam(spec.name, next)}
              value={hex}
            />
            <span className="font-mono text-[11px] uppercase text-secondary">{hex}</span>
          </div>
          {openColorReview ? <button aria-label={EFFECT_COLOR_REVIEW_COPY.launchLabel(spec.label)}
            className="btn btn-quiet focus-ring mo-press min-h-8 w-full rounded-floating bg-button-fill px-2 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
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
    return <LevelsWidget nodeId={node.id} createGesture={createGesture(spec.name)} histogram={histogram} levels={isLevelsMap(value) ? value : defaultLevelsMap()} onSet={(levels) => setParam(spec.name, levels)} />;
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
    <div className="space-y-2 rounded-floating bg-inset p-2">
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
  const format = displayScale ? formatScaledEntry : (next: number) => formatNumber(next, step);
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
      <div className="flex justify-between text-[11px] text-muted">
        <EffectParameterLabel createGesture={entryGesture} defaultValue={entryDefault} label={displayLabel ?? label}
          scrub={{ min, max, step }} value={entry} />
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

/** Opens one native gesture that carries several parameters at once; one drag is one History entry. */
export type ParamGroupGestureFactory = EffectGestureFactory<Record<string, AdjustmentParamValue>>;

interface ParamControlListProps {
  openColorReview?: OpenEffectColorReview;
  isComposing?: () => boolean;
  createGesture: (paramName: string) => EffectGestureFactory<AdjustmentParamValue>;
  /** Without it, parameters that only make sense as a pair keep their own sliders. */
  createGroupGesture?: ParamGroupGestureFactory;
  histogram: HistogramData | null;
  node: AdjustmentNode;
  setParam: (paramName: string, value: AdjustmentParamValue) => void;
  specs: readonly ParamSpec[];
  /** A parameter another part of the panel draws (the colour space, tucked under "more"). */
  skip?: string;
}

const PAIR_CONTROLS = new Set<CustomControlItem['control']>(['point', 'sizePair', 'whiteBalance']);

/**
 * Every effect parameter of one op, each drawn by the control the registry plan names. Controls still write through
 * createGesture/setParam, so history, undo and automation recording see the same parameter writes as the sliders.
 */
export function ParamControlList({ createGesture, createGroupGesture, histogram, isComposing, node, openColorReview, setParam, skip, specs }: ParamControlListProps) {
  const plan = useMemo(() => planCustomControls(node.type, specs.filter(spec => spec.name !== skip)
    .map(spec => effectParamDisplaySpec(node.type, spec))), [node.type, skip, specs]);
  return <>{plan.flatMap((item): CustomControlItem[] => PAIR_CONTROLS.has(item.control) && !createGroupGesture
    ? itemSpecs(item).map(spec => ({ id: spec.name, control: 'plain' as const, spec }))
    : [item]).map(item => item.control === 'plain'
    ? <ParamControl createGesture={createGesture} histogram={histogram} isComposing={isComposing} key={item.id} node={node}
      openColorReview={openColorReview} setParam={setParam} spec={item.spec} />
    : <CustomParamControl createGesture={createGesture} createGroupGesture={createGroupGesture} histogram={histogram} item={item}
      key={item.id} node={node} setParam={setParam} />)}</>;
}

interface CustomParamControlProps {
  createGesture: ParamControlListProps['createGesture'];
  createGroupGesture?: ParamGroupGestureFactory;
  histogram: HistogramData | null;
  item: CustomControlItem;
  node: AdjustmentNode;
  setParam: ParamControlListProps['setParam'];
}

/** Reads only the node id and the item's own parameters, so a drag tick on an unrelated sibling does not re-render it. */
function sameCustomProps(previous: CustomParamControlProps, next: CustomParamControlProps): boolean {
  return previous.item === next.item && previous.histogram === next.histogram && previous.createGesture === next.createGesture
    && previous.createGroupGesture === next.createGroupGesture && previous.setParam === next.setParam
    && previous.node.id === next.node.id
    && itemSpecs(next.item).every(spec => Object.is(previous.node.params[spec.name], next.node.params[spec.name]));
}

const CustomParamControl = memo(CustomParamControlView, sameCustomProps);

/** 0.25 reads "25%". */
const percentText = (value: number): string => Math.round(value * 100).toString() + '%';

type Scalar = Extract<ParamSpec, { kind: 'slider' | 'angle' }>;

function CustomParamControlView({ createGesture, createGroupGesture, histogram, item, node, setParam }: CustomParamControlProps) {
  const num = (spec: Scalar): number => {
    const value = node.params[spec.name];
    return typeof value === 'number' && Number.isFinite(value) ? value : spec.defaultValue as number;
  };
  const suffix = (spec: Scalar) => spec.suffix?.trim() || undefined;
  const set = (spec: Scalar) => (next: number) => setParam(spec.name, next);
  const pairGesture = <Pair extends { x: number; y: number }>(x: Scalar, y: Scalar): EffectGestureFactory<Pair> =>
    mapEffectGesture(createGroupGesture!, (pair: Pair) => ({ [x.name]: pair.x, [y.name]: pair.y }));

  switch (item.control) {
    case 'plain': return null;
    case 'angle': {
      const { spec } = item;
      return <AngleDial createGesture={createGesture(spec.name)} defaultValue={spec.defaultValue as number} label={spec.label}
        max={spec.max} min={spec.min} onSet={set(spec)} step={spec.step} value={num(spec)} />;
    }
    case 'seed': return <SeedItem createGesture={createGesture(item.spec.name)} nodeId={node.id} spec={item.spec} value={num(item.spec)} />;
    case 'notch': {
      const { spec } = item;
      return <NotchStepper createGesture={createGesture(spec.name)} defaultValue={spec.defaultValue as number} label={spec.label}
        max={spec.max} min={spec.min} onSet={set(spec)} step={spec.step} suffix={suffix(spec)} value={num(spec)} />;
    }
    case 'threshold': {
      const { spec } = item;
      return <HistogramThresholdTrack createGesture={createGesture(spec.name)} defaultValue={spec.defaultValue as number}
        histogram={histogram} label={spec.label} max={spec.max} min={spec.min} step={spec.step} suffix={suffix(spec)} value={num(spec)} />;
    }
    case 'fill': {
      const { spec } = item;
      return <FillBar createGesture={createGesture(spec.name)} defaultValue={spec.defaultValue as number} label={spec.label}
        displayScale={item.percent ? 100 : undefined} format={item.percent ? percentText : undefined} max={spec.max} min={spec.min} step={spec.step} suffix={suffix(spec)}
        tint={item.tint} value={num(spec)} />;
    }
    case 'bipolar': {
      const { spec } = item;
      return <BipolarBar createGesture={createGesture(spec.name)} defaultValue={spec.defaultValue as number} label={spec.label}
        max={spec.max} min={spec.min} step={spec.step} suffix={suffix(spec)} value={num(spec)} />;
    }
    case 'glyph': {
      const { spec } = item;
      return <RadiusGlyph createGesture={createGesture(spec.name)} defaultValue={spec.defaultValue as number} label={spec.label}
        max={spec.max} min={spec.min} onSet={set(spec)} step={spec.step} suffix={suffix(spec)} value={num(spec)} variant={item.variant} />;
    }
    case 'hueRing': {
      const { spec } = item;
      const value = node.params[spec.name];
      if (!Array.isArray(value) || value.length !== 7 || !value.every(entry => typeof entry === 'number' && Number.isFinite(entry))) return null;
      return <HueRangeRing createGesture={createGesture(spec.name) as EffectGestureFactory<number[]>} defaultValue={spec.defaultValue as number[]}
        label="Hue ring" max={spec.max} min={spec.min} step={1} value={value as number[]} />;
    }
    case 'point': {
      const { x, y } = item;
      return <PointPad createGesture={pairGesture<PointPadValue>(x, y)} defaultValue={{ x: x.defaultValue as number, y: y.defaultValue as number }}
        label={item.label} max={{ x: x.max, y: y.max }} min={{ x: x.min, y: y.min }} step={{ x: x.step, y: y.step }}
        value={{ x: num(x), y: num(y) }} />;
    }
    case 'sizePair': {
      const { x, y } = item;
      return <SizePairPad createGesture={pairGesture<SizePair>(x, y)} defaultValue={{ x: x.defaultValue as number, y: y.defaultValue as number }}
        label={item.label} max={x.max} min={x.min} step={x.step} suffix={suffix(x)} value={{ x: num(x), y: num(y) }}
        xLabel={item.xLabel} yLabel={item.yLabel} />;
    }
    case 'whiteBalance': {
      const { temperature, tint } = item;
      return <WhiteBalanceItem createGroupGesture={createGroupGesture!}
        nodeId={node.type === 'color-temperature' ? node.id : undefined}
        temperature={temperature} temperatureValue={num(temperature)} tint={tint} tintValue={num(tint)} />;
    }
    case 'mixer': {
      const { cells } = item;
      const values = {} as Record<ChannelMixerCell, number>;
      const defaults = {} as Record<ChannelMixerCell, number>;
      for (const cell of CHANNEL_MIXER_CELLS) { values[cell] = num(cells[cell]); defaults[cell] = cells[cell].defaultValue as number; }
      return <ChannelMixerMatrix createGesture={cell => createGesture(cell)()} defaultValues={defaults} label={item.label}
        max={cells.rr.max} min={cells.rr.min} onChange={(cell, next) => setParam(cell, next)} step={cells.rr.step} values={values} />;
    }
    case 'waveScope': {
      const { amplitude, wavelength, phase } = item;
      const axis = (spec: Scalar) => ({ label: spec.label, value: num(spec), min: spec.min, max: spec.max, step: spec.step,
        defaultValue: spec.defaultValue as number, createGesture: createGesture(spec.name) as EffectGestureFactory<number>, suffix: suffix(spec) });
      return <WaveScope amplitude={axis(amplitude)} phase={phase ? num(phase) * 360 : 0} wavelength={axis(wavelength)} />;
    }
  }
}

function snapWhiteBalanceAxis(value: number, spec: Scalar): number {
  const stepped = spec.min + Math.round((value - spec.min) / spec.step) * spec.step;
  return Number(clampFinite(stepped, spec.min, spec.max).toFixed(6));
}

function WhiteBalanceItem({ createGroupGesture, nodeId, temperature, tint, temperatureValue, tintValue }: {
  createGroupGesture: ParamGroupGestureFactory;
  nodeId?: string;
  temperature: Scalar;
  tint: Scalar;
  temperatureValue: number;
  tintValue: number;
}) {
  const input = useCurveInput(nodeId);
  const [picking, setPicking] = useState(false);
  const pickerButton = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { setPicking(false); }, [nodeId]);
  const pickerAvailable = Boolean(input.sample && input.layer);
  const wbGesture = useMemo(
    () => mapEffectGesture(createGroupGesture, (pair: WhiteBalanceValue) =>
      ({ [temperature.name]: pair.temperature, [tint.name]: pair.tint })),
    [createGroupGesture, temperature.name, tint.name],
  );
  const temperatureRange = useMemo(() => ({ min: temperature.min, max: temperature.max, step: temperature.step, defaultValue: temperature.defaultValue as number }), [temperature]);
  const tintRange = useMemo(() => ({ min: tint.min, max: tint.max, step: tint.step, defaultValue: tint.defaultValue as number }), [tint]);
  const closePicker = () => {
    setPicking(false);
    pickerButton.current?.focus();
  };
  const applyPick = (picked: WhiteBalanceValue) => {
    const next: WhiteBalanceValue = {
      temperature: snapWhiteBalanceAxis(picked.temperature, temperature),
      tint: snapWhiteBalanceAxis(picked.tint, tint),
    };
    if (next.temperature === temperatureValue && next.tint === tintValue) return;
    const handle = wbGesture();
    if (handle?.preview(next)) handle.commit();
  };

  return (
    <>
      <WhiteBalancePad
        createGesture={wbGesture}
        onChange={() => undefined}
        photoPicker={nodeId ? {
          active: picking,
          available: pickerAvailable,
          buttonRef: pickerButton,
          onToggle: () => setPicking(value => !value),
        } : undefined}
        temperature={temperatureValue}
        temperatureRange={temperatureRange}
        tint={tintValue}
        tintRange={tintRange}
      />
      {picking && input.sample && input.layer ? (
        <WhiteBalancePhotoPicker
          layer={input.layer}
          onClose={closePicker}
          onPick={applyPick}
          sample={input.sample}
        />
      ) : null}
    </>
  );
}

/** The seed lock is held per node for the session (see seedLock), so Reset can keep a locked seed. */
function SeedItem({ createGesture, nodeId, spec, value }: { createGesture: EffectGestureFactory<number>; nodeId: string; spec: Scalar; value: number }) {
  const locked = useSyncExternalStore(subscribeSeedLock, () => isSeedLocked(nodeId));
  return <SeedControl createGesture={createGesture} defaultValue={spec.defaultValue as number} label={spec.label} locked={locked}
    max={spec.max} min={spec.min} onLockedChange={next => setSeedLocked(nodeId, next)} step={spec.step} value={value} />;
}

/** The hue ring for Hue/Saturation's seven ranges, drawn above the per-range rows. Nothing when the node is not that shape. */
export function HueRangeRingControl({ createGesture, node, setParam, spec }: { createGesture: ParamControlListProps['createGesture']; node: AdjustmentNode; setParam: ParamControlListProps['setParam']; spec: ParamSpec }) {
  const item = useMemo((): CustomControlItem | null => isHueRangeSpec(spec) ? { id: spec.name + ':ring', control: 'hueRing', spec } : null, [spec]);
  return item ? <CustomParamControl createGesture={createGesture} histogram={null} item={item} node={node} setParam={setParam} /> : null;
}
