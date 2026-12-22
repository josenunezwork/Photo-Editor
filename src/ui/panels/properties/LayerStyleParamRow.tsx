import { useCallback, useRef, useState } from 'react';

import { layerStyleParamCoalesceKey } from '@/lib/layer/layerStyleMeta';
import { layerStyleSliderRange } from '@/lib/shell/propertiesPanelState';
import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { LayerStyleCommitOptions } from '@/state/slices/layerStyleSlice';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';

import { ADJUSTMENT_CONTROL_COPY as COPY } from './adjustmentControlCopy';
import { EffectDraftSlider, EffectNumberInput, EffectParameterLabel, formatNumber, resetEffectParameter, sliderOrigin } from './ParameterSliderControls';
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
  onSet: (value: number, options?: LayerStyleCommitOptions) => void;
}

/** A layer-style number, drawn and driven as an adjustment row: one figure to drag or type, a name that drags and resets. */
export function LayerStyleSliderControl({ accessibleLabel, admitEdit, spec, styleId, value: storedValue, defaultValue: storedDefault, onSet: setStored }: LayerStyleSliderControlProps) {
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
  // Owner changes remount this control, so its first drag must not reuse the previous mount's :1 key.
  const [instanceId] = useState(() => createId('style-gesture'));
  const runId = useRef(0);
  const [clampNotice, setClampNotice] = useState(null as string | null);

  /**
   * Style parameters have no store draft: each preview writes under one coalesce key, so a drag is one History entry
   * that undoes to the document from before it. A run joins its entry only while that entry tops History and the
   * document is the one it last wrote; after any other edit it starts again from the current document.
   */
  const createGesture = (): EffectGesture<number> | null => {
    if (!admitEdit()) return null;
    const start = value;
    let last = value;
    let run: { key: string; undoDocument: Document; written: Document | null } | null = null;
    const ownsTop = () => {
      const state = useEditorStore.getState();
      return run !== null && state.document === run.written && state.history.undoStack.at(-1)?.coalesceKey === run.key;
    };
    const cancel = () => {
      if (ownsTop()) useEditorStore.getState().undo();
      run = null;
      return true;
    };
    return {
      preview: (next) => {
        if (next === last) return true;
        const document = useEditorStore.getState().document;
        if (!document) return false;
        if (run === null || !ownsTop()) {
          runId.current += 1;
          run = { key: layerStyleParamCoalesceKey(styleId, spec.name, runId.current) + ':' + instanceId, undoDocument: document, written: null };
        }
        setStored(toStored(next), { coalesceKey: run.key, undoDocument: run.undoDocument });
        run.written = useEditorStore.getState().document;
        last = next;
        return true;
      },
      // Ending where it began is not an edit, so it leaves no entry.
      commit: () => (last === start ? cancel() : true),
      cancel,
    };
  };

  return (
    <div className="space-y-1" data-layer-style-param={spec.name}>
      <div className="flex items-baseline justify-between gap-2 text-[11px] text-muted">
        <EffectParameterLabel accessibleLabel={accessibleLabel} createGesture={createGesture} defaultValue={defaultValue} label={spec.label}
          scrub={{ min, max, step }} value={value} />
        <span className="flex min-w-0 items-baseline gap-0.5">
          <EffectNumberInput createGesture={createGesture} flush={!suffix} inline label={accessibleLabel} max={max} min={min}
            onClamp={(typed, committed) => setClampNotice(clampNoticeText(spec.label, typed, committed, suffix))}
            onSet={(next) => { setClampNotice(null); if (admitEdit()) setStored(toStored(next)); }} step={step} value={value} />
          {suffix ? <span aria-hidden="true">{suffix}</span> : null}
        </span>
      </div>
      <EffectDraftSlider createGesture={createGesture} label={accessibleLabel} max={max} min={min} step={step} value={value}
        origin={sliderOrigin({ min, max })} valueText={formatNumber(value, step) + (suffix ? ' ' + suffix : '')}
        onThumbDoubleClick={() => resetEffectParameter(createGesture, defaultValue, value)} />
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
