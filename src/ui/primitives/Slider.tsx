import type { ReactNode } from 'react';

import * as SliderPrimitive from '@radix-ui/react-slider';

import { sliderDisabledLabel, sliderFillPercent, sliderValueText } from './sliderMeta';
import { Tooltip } from './Tooltip';

interface SliderProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  label: string;
  ariaLabel?: string;
  disabled?: boolean;
  deferKeyboardCommit?: boolean;
  disabledTooltip?: ReactNode;
  onChange?: (value: number) => void;
  onCommit?: (value: number) => void;
  tooltip?: ReactNode;
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left';
  valueText?: string;
}

// UX9 G4 class 3: the thumb IS the element the census names `Opacity for layer …`, and it
// measured 14x14 on a fine pointer — under the 24px target floor, and `unspaced` on every
// desktop context because the layer rows crowd it. The box and the dot are now two elements:
// the box is the target (24px, the floor) and the dot is the paint (14px, the density the
// panels were laid out at). On a coarse pointer both are 24, so touch renders byte-identically
// to what shipped — the coarse band (`h-10` on the root) is still the finger's real target.
const THUMB_BOX_CLASS = 'grid h-6 w-6 place-items-center rounded-full';
const THUMB_DOT_CLASS = 'block h-3.5 w-3.5 rounded-full border border-border bg-primary shadow-sm [@media(pointer:coarse)]:h-6 [@media(pointer:coarse)]:w-6';

export function Slider({
  value,
  min = 0,
  max = 100,
  step = 1,
  label,
  ariaLabel,
  disabled = false,
  deferKeyboardCommit = false,
  disabledTooltip,
  onChange,
  onCommit,
  tooltip,
  tooltipSide = 'bottom',
  valueText,
}: SliderProps) {
  const disabledTooltipContent = disabledTooltip ?? tooltip;
  // Layer opacity is the most-dragged control in the product and measured 14x14
  // in a 20px band on the touch tablet, failing the coarse target floor even
  // with the spacing exception. Radix's Root takes pointer-down anywhere in the
  // band, so the 40px band is the real target and the 24px thumb is what the
  // finger aims at. Fine-pointer rendering is untouched.
  const rootClassName = 'relative flex h-5 w-full touch-none select-none items-center data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40 [@media(pointer:coarse)]:h-10';
  const displayValue = valueText ?? sliderValueText(value);

  if (disabled && disabledTooltipContent) {
    const fillPercent = sliderFillPercent(value, min, max);

    return (
      <Tooltip content={disabledTooltipContent} side={tooltipSide}>
        <span
          aria-disabled="true"
          aria-label={sliderDisabledLabel(label, ariaLabel, displayValue)}
          aria-orientation="horizontal"
          aria-valuemax={max}
          aria-valuemin={min}
          aria-valuenow={value}
          aria-valuetext={displayValue}
          className={rootClassName + ' focus-ring cursor-not-allowed opacity-40'}
          role="slider"
          tabIndex={0}
        >
          <span className="relative h-1.5 grow overflow-hidden rounded-full border border-strong bg-input">
            <span className="absolute h-full rounded-full bg-accent" style={{ width: fillPercent.toString() + '%' }} />
          </span>
          <span
            aria-hidden="true"
            className={THUMB_BOX_CLASS + ' pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2'}
            style={{ left: fillPercent.toString() + '%' }}
          >
            <span className={THUMB_DOT_CLASS} />
          </span>
        </span>
      </Tooltip>
    );
  }

  const control = (
    <SliderPrimitive.Root
      aria-label={ariaLabel ?? label}
      className={rootClassName}
      disabled={disabled}
      max={max}
      min={min}
      onValueCommit={(next) => {
        if (!disabled) {
          onCommit?.(next[0] ?? value);
        }
      }}
      onValueChange={(next) => {
        if (!disabled) {
          onChange?.(next[0] ?? value);
        }
      }}
      onKeyUp={(event) => {
        if (
          !disabled
          && !deferKeyboardCommit
          && ['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home'].includes(event.key)
        ) {
          // Radix can replace the controlled thumb after onValueChange. Commit
          // from the surviving root's keyup so keyboard previews always close
          // their host transaction even when that rerender detaches the thumb.
          onCommit?.(value);
        }
      }}
      step={step}
      value={[value]}
    >
      <SliderPrimitive.Track className="relative h-1.5 grow overflow-hidden rounded-full border border-strong bg-input">
        <SliderPrimitive.Range className="absolute h-full rounded-full bg-accent" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        aria-label={ariaLabel ?? label}
        aria-valuetext={displayValue}
        className={THUMB_BOX_CLASS + ' focus-ring transition-transform duration-150 ease-pro hover:scale-110 data-[disabled]:hover:scale-100'}
      >
        <span aria-hidden="true" className={THUMB_DOT_CLASS} />
      </SliderPrimitive.Thumb>
    </SliderPrimitive.Root>
  );

  return tooltip ? <Tooltip content={tooltip} side={tooltipSide}>{control}</Tooltip> : control;
}
