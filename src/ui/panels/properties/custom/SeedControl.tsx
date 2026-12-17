import { Lock, LockOpen } from 'lucide-react';
import { useEffect, useState, type KeyboardEvent } from 'react';

import { clampFinite } from '@/lib/mathUtils';

import { EffectNumberInput, EffectParameterLabel, formatNumber } from '@/ui/panels/properties/ParameterSliderControls';
import type { EffectGestureFactory } from '@/ui/panels/properties/useEffectDraftGesture';

export interface SeedControlProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  /** Opens one History transaction per roll, drag, key press or reset. */
  createGesture: EffectGestureFactory<number>;
  /** Live tick for every previewed value, before the gesture commits. */
  onChange?: (value: number) => void;
  /** A locked seed cannot be rolled; the host reads this to keep it through "Reset all" and presets. */
  locked?: boolean;
  onLockedChange?: (locked: boolean) => void;
  /** Picks the next seed; defaults to a random value on the step grid. Injectable so a roll is testable. */
  rollSeed?: (current: number) => number;
}

function snap(value: number, min: number, max: number, step: number): number {
  const grid = step > 0 ? step : 1;
  const snapped = min + Math.round((value - min) / grid) * grid;
  const next = Number(clampFinite(snapped, min, max).toFixed(6));
  return next === 0 ? 0 : next;
}

function randomSeed(current: number, min: number, max: number, step: number): number {
  const cells = Math.floor((max - min) / (step > 0 ? step : 1));
  if (cells < 1) return current;
  for (let attempt = 0; attempt < 4; attempt++) {
    const next = snap(min + Math.floor(Math.random() * (cells + 1)) * step, min, max, step);
    if (next !== current) return next;
  }
  return snap(current + step > max ? current - step : current + step, min, max, step);
}

/** A crisp 16-unit die: a 1.5px rounded square with solid pips at the button's full text colour. */
export function DiceGlyph() {
  return <svg aria-hidden="true" data-seed-die="" width="16" height="16" viewBox="0 0 16 16" fill="none" focusable="false">
    <rect x="2.75" y="2.75" width="10.5" height="10.5" rx="2.5" stroke="currentColor" strokeWidth="1.5" />
    <g fill="currentColor" data-seed-pips="">
      <circle cx="5.75" cy="5.75" r="1" /><circle cx="10.25" cy="5.75" r="1" /><circle cx="8" cy="8" r="1" />
      <circle cx="5.75" cy="10.25" r="1" /><circle cx="10.25" cy="10.25" r="1" />
    </g>
  </svg>;
}

function useReducedMotion(): boolean {
  const query = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [reduced, setReduced] = useState(query);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const list = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(list.matches);
    list.addEventListener?.('change', update);
    return () => list.removeEventListener?.('change', update);
  }, []);
  return reduced;
}

/**
 * A seed for noise, scatter and plasma: a typeable, scrubbable figure, a dice button that rolls a new seed and a lock.
 * There is no track: a seed has no meaningful place on a range. Every change is one History entry.
 */
export function SeedControl({ label, value, min, max, step = 1, defaultValue, createGesture, onChange, locked = false, onLockedChange, rollSeed }: SeedControlProps) {
  const reduced = useReducedMotion();
  const [turns, setTurns] = useState(0);
  const apply = (next: number): boolean => {
    const handle = createGesture();
    if (!handle || !handle.preview(next)) { handle?.cancel(); return false; }
    onChange?.(next);
    return handle.commit();
  };
  const roll = () => {
    if (locked) return;
    const next = snap(rollSeed ? rollSeed(value) : randomSeed(value, min, max, step), min, max, step);
    if (!reduced) setTurns(count => count + 1);
    if (next !== value) apply(next);
  };

  // Arrows step inside the field itself; the page keys are the only extra the number input lacks.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if ((event.key !== 'PageUp' && event.key !== 'PageDown') || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    const next = snap(value + (event.key === 'PageUp' ? 10 : -10) * step, min, max, step);
    if (next !== value) apply(next);
  };

  const iconProps = { absoluteStrokeWidth: true, 'aria-hidden': true, size: 16, strokeWidth: 1 } as const;
  const text = formatNumber(value, step);
  const button = 'focus-ring grid h-8 w-8 shrink-0 place-items-center rounded-floating bg-control-fill transition-[color,box-shadow] duration-150 ease-pro motion-reduce:transition-none [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 hover:shadow-[0_0_0_1px_var(--accent),0_0_10px_var(--accent-veil)]';
  const field = 'min-w-0 [&_input]:h-8 [&_input]:w-24 [&_input]:font-mono [@media(pointer:coarse)]:[&_input]:h-11'
    + (locked ? ' [&_input]:bg-accent-surface' : '');

  return <div role="group" aria-label={label} data-motion={reduced ? 'off' : 'on'} data-locked={locked ? '' : undefined}
    className="flex items-center justify-between gap-2 text-[11px] text-muted" onKeyDown={onKeyDown}>
    <EffectParameterLabel createGesture={createGesture} defaultValue={defaultValue} label={label} scrub={{ min, max, step }} value={value} />
    <span className="flex items-center gap-1">
      <span className={field} title={'Seed ' + text}>
        <EffectNumberInput createGesture={createGesture} label={label + ' value'} max={max} min={min} step={step} value={value} exact onSet={apply} />
      </span>
      <button type="button" aria-label={'Roll a new ' + label.toLowerCase()} aria-disabled={locked || undefined}
        title={locked ? 'Seed locked' : 'Roll a new seed'}
        className={button + ' text-secondary ' + (locked ? 'cursor-not-allowed opacity-45 hover:shadow-none hover:text-secondary' : 'hover:text-[var(--ask)]')} onClick={roll}>
        <span className="grid place-items-center transition-transform duration-200 ease-pro motion-reduce:transition-none" data-testid="seed-dice"
          style={{ transform: 'rotate(' + turns * 180 + 'deg)' }}>
          <DiceGlyph />
        </span>
      </button>
      <button type="button" aria-label={'Lock ' + label.toLowerCase()} aria-pressed={locked}
        title={locked ? 'Locked: kept through Reset all and presets' : 'Keep this seed through Reset all and presets'}
        className={button + (locked ? ' text-accent' : ' text-secondary hover:text-primary')} onClick={() => onLockedChange?.(!locked)}>
        {locked ? <Lock {...iconProps} /> : <LockOpen {...iconProps} />}
      </button>
    </span>
  </div>;
}
