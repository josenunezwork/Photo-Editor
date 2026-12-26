import { useState } from 'react';

import type { LucideIcon } from 'lucide-react';

import type { VectorStyleOption } from '@/lib/vector/vectorLayer';
import {
  CapButt, CapRound, CapSquare, JoinBevel, JoinMiter, JoinRound, StrokeCentered, StrokeInside, StrokeOutside,
} from '@/ui/icons/glyphs/strokeStyle';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import type { SliderKind } from '@/ui/primitives/sliderArt';
import { sliderValueText } from '@/ui/primitives/sliderMeta';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';

import { EffectDraftSlider, EffectNumberInput, EffectParameterLabel, resetEffectParameter } from './ParameterSliderControls';
import type { undoColorPick } from './undoColorPick';
import type { VectorStyleGesture } from './useVectorStyleTarget';
import { vectorStepGesture } from './vectorStepGesture';

/**
 * A length of the chosen shape in pixels, drawn and driven as every other row of the panel: drag, type, or double-click
 * its name. Up to 10 px in tenths, and in tenths with Alt anywhere.
 */
export function VectorLengthRow({ defaultValue, disabled, kind, label, max, onSet, takeBack, value }: {
  /** Omitted where there is no value to go back to. */
  defaultValue?: number;
  disabled: boolean;
  kind: SliderKind;
  label: string;
  max: number;
  onSet: (value: number, gesture?: VectorStyleGesture) => void;
  takeBack: typeof undoColorPick;
  value: number;
}) {
  const [clampNotice, setClampNotice] = useState(null as string | null);
  const createGesture = () => (disabled ? null : vectorStepGesture(value, onSet, takeBack));
  return (
    <fieldset className={disabled ? 'pointer-events-none min-w-0 space-y-1 opacity-dim' : 'min-w-0 space-y-1'} disabled={disabled}>
      <div className="flex items-baseline justify-between gap-2 text-[11px] text-muted">
        <EffectParameterLabel createGesture={createGesture} defaultValue={defaultValue} label={label} scrub={{ fineStep: 0.1, min: 0, max, step: 1 }} value={value} />
        <span className="flex min-w-0 items-baseline gap-0.5">
          <EffectNumberInput createGesture={createGesture} fineStep={0.1} inline label={label} max={max} min={0}
            onClamp={(typed, committed) => setClampNotice(clampNoticeText(label, typed, committed, 'px'))}
            onSet={(next) => { setClampNotice(null); if (!disabled) onSet(next); }} step={1} value={value} />
          <span aria-hidden="true">px</span>
        </span>
      </div>
      <EffectDraftSlider createGesture={createGesture} defaultValue={defaultValue} eased="length" kind={kind} label={label} max={max} min={0}
        onThumbDoubleClick={() => resetEffectParameter(createGesture, defaultValue, value)} step={1} value={value} valueText={sliderValueText(value, ' px')} />
      <ClampNotice text={clampNotice} />
    </fieldset>
  );
}

const GLYPHS: Readonly<Record<'align' | 'cap' | 'join', Readonly<Record<string, LucideIcon>>>> = {
  align: { center: StrokeCentered, inside: StrokeInside, outside: StrokeOutside },
  cap: { round: CapRound, butt: CapButt, square: CapSquare },
  join: { round: JoinRound, miter: JoinMiter, bevel: JoinBevel },
};

/** One choice about how a stroke is drawn, each shown as what it does to the line. */
export function StrokeChoice({ accessibleLabel, disabled, kind, label, onChange, options, value }: {
  accessibleLabel: string;
  disabled: boolean;
  kind: keyof typeof GLYPHS;
  label: string;
  onChange: (value: string) => void;
  options: readonly VectorStyleOption[];
  value: string;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <span aria-hidden="true" className="block text-[11px] text-muted">{label}</span>
      <ToggleGroup
        items={options.map((option) => {
          const Glyph = GLYPHS[kind][option.value];
          return { ...option, disabled, icon: Glyph ? <Glyph size={16} /> : undefined, iconOnly: true };
        })}
        label={accessibleLabel}
        onValueChange={onChange}
        value={value}
      />
    </div>
  );
}
