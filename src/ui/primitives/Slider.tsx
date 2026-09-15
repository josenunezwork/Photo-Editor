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
            className="pointer-events-none absolute top-1/2 block h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-border bg-primary shadow-sm [@media(pointer:coarse)]:h-6 [@media(pointer:coarse)]:w-6"
            style={{ left: fillPercent.toString() + '%' }}
          />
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
        className="focus-ring block h-3.5 w-3.5 rounded-full border border-border bg-primary shadow-sm transition-transform duration-150 ease-pro hover:scale-110 data-[disabled]:hover:scale-100 [@media(pointer:coarse)]:h-6 [@media(pointer:coarse)]:w-6"
      />
    </SliderPrimitive.Root>
  );

  return tooltip ? <Tooltip content={tooltip} side={tooltipSide}>{control}</Tooltip> : control;
}
