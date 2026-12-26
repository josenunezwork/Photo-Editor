import type { Ref } from 'react';

import { ADDED_LIGHT_BOUNDS, ADDED_LIGHT_DEFAULTS, type AddedLightLamp } from '@/model/AddedLight';
import { DraftNumberInput, Slider } from '@/ui/primitives';
import { heldClampNotice, type HeldClampNotice } from '@/ui/primitives/clampNotice';

import { ADD_LIGHT_COPY as COPY } from './addLightCopy';

/** What a light can be set to, in the order the window shows it. */
export const LIGHT_VALUES = ['strength', 'size', 'warmth', 'softness'] as const;

/** One value of the chosen light: its name, the number and the slider. */
export function LightValueRow({ name, lamp, disabled, thumbRef, onChange, onNotice }: Readonly<{
  name: (typeof LIGHT_VALUES)[number];
  /** The chosen light; null while the photo is read. */
  lamp: AddedLightLamp | null;
  disabled: boolean;
  thumbRef?: Ref<HTMLSpanElement>;
  onChange: (patch: Partial<AddedLightLamp>) => void;
  onNotice: (notice: HeldClampNotice | null) => void;
}>) {
  const { min, max } = ADDED_LIGHT_BOUNDS[name];
  const start = ADDED_LIGHT_DEFAULTS[name];
  const label = COPY[name];
  const value = lamp?.[name] ?? start;
  const bothWays = min < 0;
  const unit = bothWays ? '' : '%';
  const change = (next: number) => { onNotice(null); onChange({ [name]: Math.round(next) }); };
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] leading-4 text-secondary">{label}</span>
        <DraftNumberInput
          aria-label={`${label} value`}
          disabled={disabled}
          flush
          label=""
          math
          max={max}
          min={min}
          onClamp={(typed, kept) => onNotice(heldClampNotice(label, typed, kept, unit))}
          onCommit={change}
          step={1}
          unit={unit || undefined}
          value={value}
          variant="inline"
        />
      </div>
      <Slider
        defaultValue={start}
        disabled={disabled}
        // With a reason to show, a slider that waits keeps the focus: the first one has it while the photo is read.
        disabledTooltip={lamp ? COPY.keeping : COPY.preparing}
        kind={bothWays ? 'temperature' : 'amount'}
        label={label}
        max={max}
        min={min}
        onChange={change}
        origin={bothWays ? 0 : undefined}
        thumbRef={thumbRef}
        value={value}
        valueText={`${bothWays && value > 0 ? '+' : ''}${value}${unit}`}
      />
    </div>
  );
}
