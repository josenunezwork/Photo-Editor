import { clsx } from 'clsx';

import { formatNumber } from '@/ui/panels/properties/ParameterSliderControls';

import { FillBar, type FillBarProps } from './FillBar';

export interface BipolarBarProps extends Omit<FillBarProps, 'tint' | 'negativeTint'> {
  /** Colour of the part above zero. Default: the accent. */
  plusTint?: string;
  /** Colour of the part below zero. Default: a quiet neutral, so "more" reads as the active direction. */
  minusTint?: string;
}

/** "+0.25", "-0.5", "0": the sign is the point of a bar that grows both ways. */
export function signedText(value: number, text: string): string {
  return value > 0 ? '+' + text : text;
}

/**
 * A fill-bar for a value that runs from negative to positive (brightness, contrast, exposure, shift). It is the
 * FillBar underneath, so drag, typing, keys, reset and commit timing are the same; this adds a visible zero notch,
 * a signed readout and a quiet colour for the minus side. Double-click resets to the default.
 */
export function BipolarBar({ plusTint, minusTint, format, suffix = '', step, min, max, className, ...rest }: BipolarBarProps) {
  const span = max - min;
  const zero = span > 0 ? Math.min(1, Math.max(0, -min / span)) : 0;
  const unit = /^[A-Za-z]/.test(suffix) ? ' ' + suffix : suffix;
  const text = format ?? ((value: number) => formatNumber(value, step) + unit);
  return (
    <div className={clsx('relative w-full', className)} data-bipolar-bar={rest.label}>
      <FillBar {...rest} format={value => signedText(value, text(value))} max={max} min={min} negativeTint={minusTint ?? 'var(--text-secondary)'}
        step={step} suffix={suffix} tint={plusTint ?? 'var(--accent)'} />
      <span aria-hidden="true" className="pointer-events-none absolute top-0 z-20 h-1.5 w-0.5 -translate-x-1/2 rounded-b bg-primary opacity-60" data-zero-notch="" style={{ left: zero * 100 + '%' }} />
      <span aria-hidden="true" className="pointer-events-none absolute bottom-0 z-20 h-1.5 w-0.5 -translate-x-1/2 rounded-t bg-primary opacity-60" style={{ left: zero * 100 + '%' }} />
    </div>
  );
}
