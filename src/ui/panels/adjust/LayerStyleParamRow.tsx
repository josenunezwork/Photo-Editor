import { useCallback, useRef, useState } from 'react';

import { layerStyleSliderRange } from '@/lib/shell/adjustPanelNotes';
import { useEditorStore } from '@/state/editorStore';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { Dial } from '@/ui/primitives/Dial';
import { sliderKindOfParam } from '@/ui/primitives/sliderArt';

import { ADJUSTMENT_CONTROL_COPY as COPY } from './adjustmentControlCopy';
import { EffectDraftSlider, EffectNumberInput, EffectParameterLabel, formatNumber, resetEffectParameter, sliderOrigin } from './ParameterSliderControls';
import { createLayerPropertyGesture } from './layerPropertyGesture';
import type { EffectGesture } from './useEffectDraftGesture';

interface LayerStyleNumberSpec {
  name: string;
  label: string;
  min?: number;
  max?: number;
  step?: number;
  /** The row shows and accepts `value * scale` (100 turns a stored 0..1 into a percent). */
  scale?: number;
  suffix?: string;
}

interface LayerStyleSliderControlProps {
  /** Asked once when a gesture or typed entry begins; false refuses it, having told the person why. */
  admitEdit: () => boolean;
  accessibleLabel: string;
  spec: LayerStyleNumberSpec;
  styleId: string;
  value: number;
  defaultValue?: number;
  /** Set for an angle, which is a dial beside its figure: which way a growing value turns on the photo. */
  turns?: 'clockwise' | 'counterclockwise';
  onSet: (value: number) => void;
}

/** A layer-style number, drawn and driven as an adjustment row: one figure to drag or type, a name that drags and resets. */
export function LayerStyleSliderControl({ accessibleLabel, admitEdit, spec, styleId, value: storedValue, defaultValue: storedDefault, turns, onSet: setStored }: LayerStyleSliderControlProps) {
  // Every control below works in display units; only the write divides back to the stored value.
  const scale = spec.scale ?? 1;
  const toDisplay = (stored: number) => (scale === 1 ? stored : Number((stored * scale).toFixed(6)));
  const toStored = (shown: number) => (scale === 1 ? shown : shown / scale);
  const step = toDisplay(spec.step ?? 1);
  const value = toDisplay(storedValue);
  // A scaled style can sit past the slider's usual end; the range widens to it and holds while this control lives.
  const heldRange = useRef(undefined as { min: number; max: number } | undefined);
  const { min, max } = heldRange.current = layerStyleSliderRange(toDisplay(spec.min ?? 0), toDisplay(spec.max ?? 100), value, heldRange.current);
  const defaultValue = storedDefault === undefined ? undefined : toDisplay(storedDefault);
  const suffix = spec.suffix?.trim();
  // A line's width takes tenths, as a shape's own line does.
  const fineStep = spec.name === 'width' ? step / 10 : undefined;
  const [clampNotice, setClampNotice] = useState(null as string | null);

  /** A drag previews live and writes one History entry when it ends; Escape puts the start value back and writes none. */
  const createGesture = (): EffectGesture<number> | null => {
    if (!admitEdit()) return null;
    const layerId = useEditorStore.getState().activeLayerId;
    if (!layerId) return null;
    const start = value;
    let last = value;
    const run = createLayerPropertyGesture(layerId, { kind: 'style', styleId, param: spec.name });
    return {
      preview: (next) => {
        if (next === last) return true;
        if (!run.preview(toStored(next))) return false;
        last = next;
        return true;
      },
      // Ending where it began is not an edit, so it leaves no entry.
      commit: () => (last === start ? run.cancel() : run.commit()),
      cancel: run.cancel,
    };
  };

  return (
    <div className="space-y-1" data-layer-style-param={spec.name}>
      <div className={'flex justify-between gap-2 text-[11px] text-muted ' + (turns ? 'items-center' : 'items-baseline')}>
        <EffectParameterLabel accessibleLabel={accessibleLabel} createGesture={createGesture} defaultValue={defaultValue} label={spec.label}
          scrub={{ fineStep, max, min, step }} value={value} />
        <span className={'flex min-w-0 gap-0.5 ' + (turns ? 'items-center' : 'items-baseline')}>
          {turns ? <span className="mr-1.5 flex"><Dial createGesture={createGesture} defaultValue={defaultValue} label={accessibleLabel} max={max} min={min} size="row" step={step} turns={turns} value={value} /></span> : null}
          <EffectNumberInput createGesture={createGesture} fineStep={fineStep} flush={!suffix} inline label={accessibleLabel} max={max} min={min}
            onClamp={(typed, committed) => setClampNotice(clampNoticeText(spec.label, typed, committed, suffix))}
            onSet={(next) => { setClampNotice(null); if (admitEdit()) setStored(toStored(next)); }} step={step} value={value} />
          {suffix ? <span aria-hidden="true" className={turns ? '-ml-1' : undefined}>{suffix}</span> : null}
        </span>
      </div>
      {turns ? null : <EffectDraftSlider createGesture={createGesture} label={accessibleLabel} max={max} min={min} step={step} value={value}
        defaultValue={typeof defaultValue === 'number' ? defaultValue : undefined} eased={fineStep ? 'length' : undefined} kind={sliderKindOfParam(spec.name)}
        origin={sliderOrigin({ min, max })} valueText={formatNumber(value, fineStep ?? step) + (suffix ? ' ' + suffix : '')}
        onThumbDoubleClick={() => resetEffectParameter(createGesture, defaultValue, value)} />}
      <ClampNotice text={clampNotice} />
    </div>
  );
}

/** The name beside a style's color or choice: brighter off its default, and a double-click (or Enter) resets it. */
export function LayerStyleParamName({ accessibleLabel, defaultValue, label, onReset, value }: {
  accessibleLabel: string;
  defaultValue: unknown;
  label: string;
  onReset: () => void;
  value: unknown;
}) {
  const edited = value !== defaultValue;
  const reset = useCallback(() => { if (edited) onReset(); }, [edited, onReset]);
  return (
    <button
      aria-label={COPY.resetLabel(accessibleLabel)}
      className={'focus-ring justify-self-start rounded text-left text-[11px] ' + (edited ? 'text-primary' : 'text-muted')}
      data-edited={edited ? '' : undefined}
      onClick={(event) => { if (event.detail === 0) reset(); }}
      onDoubleClick={reset}
      title={COPY.resetHelp}
      type="button"
    >
      {label}
    </button>
  );
}
