import { useRef, useState } from 'react';

import { HUE_RANGE_LABELS, SELECTIVE_COLOR_RANGES, type OpDefinition, type ParamSpec, type SliderParamSpec } from '@/engine/ops/registry';
import type { AdjustmentNode, AdjustmentParamValue } from '@/model/AdjustmentNode';
import type { HistogramData } from '@/model/Histogram';
import { Select } from '@/ui/primitives';

import { ArraySliderEntryControl, ParamControl, type ArrayEntryDisplayScale } from './ParamControl';
import { BALANCE_RANGE_LABELS, RANGE_ADJUSTMENT_COPY as COPY } from './rangeAdjustmentCopy';
import { HueRangeRing } from './custom/HueRangeRing';
import { isHueRangeSpec } from './custom/customControlRegistry';
import type { EffectGestureFactory } from './useEffectDraftGesture';

interface RangeConfiguration {
  labels: readonly string[];
  parameters: readonly string[];
  selectorLabel: string;
  scope: string;
  sharedName: string;
  sharedKind: ParamSpec['kind'];
}

const CONFIGURATIONS = {
  'hue-saturation': {
    labels: HUE_RANGE_LABELS, parameters: ['hue', 'saturation', 'lightness'],
    selectorLabel: COPY.colorRange, scope: COPY.overlapScope, sharedName: 'overlap', sharedKind: 'slider',
  },
  'color-balance': {
    labels: BALANCE_RANGE_LABELS, parameters: ['cyanRed', 'magentaGreen', 'yellowBlue'],
    selectorLabel: COPY.tonalRange, scope: COPY.luminosityScope, sharedName: 'preserveLuminosity', sharedKind: 'checkbox',
  },
  'selective-color': {
    labels: SELECTIVE_COLOR_RANGES, parameters: ['cyan', 'magenta', 'yellow', 'black'],
    selectorLabel: COPY.colorRange, scope: COPY.methodScope, sharedName: 'mode', sharedKind: 'choice',
  },
} satisfies Record<string, RangeConfiguration>;

/** Hue is stored -1..1; people read degrees (1 = 180°). The other shares read as percentages like every effect row. */
const HUE_SATURATION_DISPLAY: Readonly<Record<string, ArrayEntryDisplayScale>> = {
  hue: { scale: 180, suffix: '°', step: 1 },
};

interface RangeParameter {
  spec: SliderParamSpec;
  value: number[];
}

interface RangeAdjustmentLayout {
  configuration: RangeConfiguration;
  parameters: RangeParameter[];
  shared: ParamSpec;
}

/** Unknown or malformed shapes remain with ParamControl; this projection never normalizes nodes. */
export function rangeAdjustmentLayout(node: AdjustmentNode, definition: OpDefinition): RangeAdjustmentLayout | null {
  if (node.type !== 'hue-saturation' && node.type !== 'color-balance' && node.type !== 'selective-color') return null;
  const configuration = CONFIGURATIONS[node.type];
  if (definition.type !== node.type || definition.params.length !== configuration.parameters.length + 1) return null;
  const parameters: RangeParameter[] = [];
  for (const [index, name] of configuration.parameters.entries()) {
    const spec = definition.params[index];
    const value = node.params[name];
    const defaults = spec?.defaultValue;
    if (!spec || spec.name !== name || (spec.kind !== 'slider' && spec.kind !== 'angle')
      || !Array.isArray(value) || value.length !== configuration.labels.length
      || !configuration.labels.every((_label, entryIndex) => typeof value[entryIndex] === 'number' && Number.isFinite(value[entryIndex]))
      || !Array.isArray(defaults) || defaults.length !== value.length
      || !configuration.labels.every((_label, entryIndex) => Number.isFinite(defaults[entryIndex]))) return null;
    parameters.push({ spec, value });
  }
  const shared = definition.params[configuration.parameters.length];
  if (!shared || shared.name !== configuration.sharedName || shared.kind !== configuration.sharedKind) return null;
  const sharedValue = node.params[shared.name];
  if ((shared.kind === 'slider' && (typeof sharedValue !== 'number' || !Number.isFinite(sharedValue)))
    || (shared.kind === 'checkbox' && typeof sharedValue !== 'boolean')
    || (shared.kind === 'choice' && (typeof sharedValue !== 'string' || !shared.options.some(option => option.value === sharedValue)))) return null;
  return { configuration, parameters, shared };
}

/** Selector options; a range whose entries differ from the op defaults carries an edited marker. */
export function rangeSelectorOptions({ configuration, parameters }: RangeAdjustmentLayout): { label: string; value: string }[] {
  return configuration.labels.map((label, index) => {
    const edited = parameters.some(({ spec, value }) => value[index] !== (spec.defaultValue as readonly number[])[index]);
    return { label: edited ? label + COPY.editedSuffix : label, value: String(index) };
  });
}

interface RangeAdjustmentEditorProps {
  admit: () => boolean;
  createGesture: (paramName: string) => EffectGestureFactory<AdjustmentParamValue>;
  histogram: HistogramData | null;
  isComposing: () => boolean;
  layout: RangeAdjustmentLayout;
  node: AdjustmentNode;
  setParam: (paramName: string, value: AdjustmentParamValue) => void;
}

export function RangeAdjustmentEditor({ admit, createGesture, histogram, isComposing, layout, node, setParam }: RangeAdjustmentEditorProps) {
  // A color cast is worked on in the midtones first, as in Photoshop and GIMP.
  const [rangeIndex, setRangeIndex] = useState(node.type === 'color-balance' ? BALANCE_RANGE_LABELS.indexOf('Midtones') : 0);
  const selectorRef = useRef<HTMLButtonElement | null>(null);
  const { configuration, parameters, shared } = layout;
  const sharedValue = node.params[shared.name] ?? shared.defaultValue;
  // Keep Overlap mounted on All colors once shown so dragging or arrowing it down to 0% commits instead of cancelling.
  const [overlapShownOnAllFor, setOverlapShownOnAllFor] = useState<string | null>(
    () => (node.type === 'hue-saturation' && sharedValue !== 0 ? node.id : null),
  );
  if (node.type === 'hue-saturation' && rangeIndex === 0 && sharedValue !== 0 && overlapShownOnAllFor !== node.id) {
    setOverlapShownOnAllFor(node.id);
  }
  const rangeLabel = configuration.labels[rangeIndex]!;
  const options = rangeSelectorOptions(layout);

  const ring = node.type === 'hue-saturation' ? parameters.find(({ spec }) => spec.name === 'hue') : undefined;
  /** One selection for the ring and the select: the ring's node order is the select's range order. View state only. */
  const chooseRange = (nextIndex: number): boolean => {
    if (nextIndex < 0 || nextIndex >= options.length || nextIndex === rangeIndex || isComposing() || !admit()) return false;
    if (node.type === 'hue-saturation') {
      setOverlapShownOnAllFor(nextIndex === 0 && sharedValue !== 0 ? node.id : null);
    }
    setRangeIndex(nextIndex);
    return true;
  };

  return <div className="space-y-3">
    {ring && isHueRangeSpec(ring.spec) && ring.value.length === 7
      ? <HueRangeRing createGesture={createGesture(ring.spec.name) as EffectGestureFactory<number[]>} defaultValue={ring.spec.defaultValue as number[]}
        label="Hue ring" max={ring.spec.max} min={ring.spec.min} onSelect={chooseRange} selected={rangeIndex} step={1} value={ring.value} />
      : null}
    <div className="grid grid-cols-[78px_minmax(0,1fr)] items-center gap-2"
      onPointerDownCapture={event => {
        if (!isComposing()) return;
        event.preventDefault();
        event.stopPropagation();
      }}
      onClickCapture={event => {
        if (!isComposing()) return;
        event.preventDefault();
        event.stopPropagation();
      }}
      onKeyDownCapture={event => {
        if (!isComposing() && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) return;
        event.preventDefault();
        event.stopPropagation();
      }}>
      <div className="text-[11px] text-muted">{configuration.selectorLabel}</div>
      <Select className="w-full" label={configuration.selectorLabel} options={options}
        triggerRef={selectorRef} value={String(rangeIndex)} onChange={next => {
          const nextIndex = options.findIndex(option => option.value === next);
          if (!chooseRange(nextIndex)) return;
          selectorRef.current?.focus({ preventScroll: true });
        }} />
    </div>
    <div className="space-y-3" role="group" aria-label={rangeLabel}>
      {parameters.map(({ spec, value }) => <ArraySliderEntryControl
        createGesture={createGesture(spec.name)}
        displayLabel={node.type === 'hue-saturation' && (spec.name === 'hue' || spec.name === 'saturation' || spec.name === 'lightness')
          ? COPY[spec.name] : spec.label}
        displayScale={node.type === 'hue-saturation' ? HUE_SATURATION_DISPLAY[spec.name] : undefined}
        index={rangeIndex} key={spec.name + ':' + rangeIndex} label={rangeLabel}
        onSet={next => setParam(spec.name, next)} spec={spec} value={value} />)}
    </div>
    {node.type === 'hue-saturation' && rangeIndex === 0 && sharedValue === 0 && overlapShownOnAllFor !== node.id ? null : (
      <div aria-label={COPY.effectWide} className="space-y-1.5 border-t border-border pt-3" role="group">
        <ParamControl createGesture={createGesture} histogram={histogram} node={node} setParam={setParam} spec={shared} />
        <p className="text-[11px] leading-4 text-secondary">{configuration.scope}</p>
      </div>
    )}
  </div>;
}
