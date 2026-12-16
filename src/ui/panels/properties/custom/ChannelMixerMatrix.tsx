import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';

import { clsx } from 'clsx';
import { TriangleAlert } from 'lucide-react';

import { clampFinite } from '@/lib/mathUtils';
import { evaluateNumberExpression } from '@/lib/shell/numberMath';
import { isScrubGesture, scrubMultiplier, scrubValue } from '@/lib/shell/scrub';

import type { EffectGesture } from '@/ui/panels/properties/useEffectDraftGesture';

export const CHANNEL_MIXER_CELLS = ['rr', 'rg', 'rb', 'gr', 'gg', 'gb', 'br', 'bg', 'bb'] as const;
export type ChannelMixerCell = typeof CHANNEL_MIXER_CELLS[number];

const CHANNELS = [
  { key: 'r', name: 'Red', wash: 'bg-graph-red' },
  { key: 'g', name: 'Green', wash: 'bg-graph-green' },
  { key: 'b', name: 'Blue', wash: 'bg-graph-blue' },
] as const;

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
/** A row whose weights sum further than this from 1 (100%) changes overall brightness. */
const SUM_TOLERANCE = 0.005;

export interface ChannelMixerMatrixProps {
  /** Names the group for assistive technology, e.g. "Channel Mixer". */
  label: string;
  values: Record<ChannelMixerCell, number>;
  min: number;
  max: number;
  step: number;
  /** Per-cell reset target; omitted cells reset to the identity matrix (1 on the diagonal, 0 elsewhere). */
  defaultValues?: Partial<Record<ChannelMixerCell, number>>;
  /** Live value for one cell. Used when no gesture factory is given, and by the typed and keyboard paths alike. */
  onChange: (name: ChannelMixerCell, value: number) => void;
  /** Opens one history transaction per drag, typed entry or held key. Without it, `onChange` fires directly. */
  createGesture?: (name: ChannelMixerCell) => EffectGesture<number> | null;
}

function subscribeReducedMotion(notify: () => void): () => void {
  let query = null as MediaQueryList | null;
  try { query = globalThis.matchMedia?.(REDUCED_MOTION_QUERY) ?? null; } catch { query = null; }
  query?.addEventListener?.('change', notify);
  return () => query?.removeEventListener?.('change', notify);
}

function reducedMotionNow(): boolean {
  try { return globalThis.matchMedia?.(REDUCED_MOTION_QUERY).matches === true; } catch { return false; }
}

const percentText = (value: number): string => String(Number((value * 100).toFixed(1)));

const defaultFor = (name: ChannelMixerCell, defaults: ChannelMixerMatrixProps['defaultValues']): number =>
  defaults?.[name] ?? (name[0] === name[1] ? 1 : 0);

/** Fill geometry as fractions of the tile: the bar spans from zero to the value, so a negative weight fills leftward. */
export function mixerFill(value: number, min: number, max: number): { start: number; size: number; zero: number } {
  const span = max - min || 1;
  const zero = clampFinite((0 - min) / span, 0, 1);
  const at = clampFinite((value - min) / span, 0, 1);
  const start = Math.min(zero, at);
  return { start, size: Math.max(zero, at) - start, zero };
}

interface MixerCellProps {
  name: ChannelMixerCell;
  output: string;
  source: typeof CHANNELS[number];
  value: number;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  reduced: boolean;
  open: (name: ChannelMixerCell, start: number) => EffectGesture<number> | null;
}

function MixerCell({ name, output, source, value, min, max, step, defaultValue, reduced, open }: MixerCellProps) {
  const drag = useRef(null as { pointerId: number; x: number; value: number; handle: EffectGesture<number> | null; retire?: () => void } | null);
  const keys = useRef({ handle: null as EffectGesture<number> | null, held: new Set<string>(), last: value });
  const [active, setActive] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const fieldRef = useRef(null as HTMLInputElement | null);
  const settledEdit = useRef(false);

  useEffect(() => () => {
    drag.current?.retire?.();
    drag.current?.handle?.cancel();
    keys.current.handle?.cancel();
    drag.current = null;
    keys.current.handle = null;
  }, []);
  useEffect(() => {
    if (editing) { fieldRef.current?.focus(); fieldRef.current?.select(); }
  }, [editing]);

  const commitOnce = (next: number): void => {
    const target = clampFinite(Number(next.toFixed(6)), min, max);
    if (target === value) return;
    const handle = open(name, value);
    if (handle?.preview(target)) handle.commit();
  };

  const settleDrag = (event: PointerEvent<HTMLDivElement>, cancel: boolean): void => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    current.retire?.();
    setActive(false);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (current.handle) { if (cancel) current.handle.cancel(); else current.handle.commit(); return; }
    if (!cancel) { settledEdit.current = false; setDraft(percentText(value)); setEditing(true); }
  };

  const endKeys = (cancel = false): void => {
    const held = keys.current;
    held.held.clear();
    const handle = held.handle;
    held.handle = null;
    if (handle) { if (cancel) handle.cancel(); else handle.commit(); }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey) return;
    if (event.key === 'Escape') {
      const current = drag.current;
      if (current?.handle) {
        event.preventDefault(); event.stopPropagation();
        drag.current = null; current.retire?.(); setActive(false);
        current.handle.cancel();
      } else if (keys.current.handle) { event.preventDefault(); event.stopPropagation(); endKeys(true); }
      return;
    }
    if (event.key === 'Enter' || event.key === 'F2') {
      event.preventDefault();
      settledEdit.current = false; setDraft(percentText(value)); setEditing(true);
      return;
    }
    const amount = step * scrubMultiplier({ shift: event.shiftKey, alt: event.altKey });
    const base = keys.current.handle ? keys.current.last : value;
    let next = null as number | null;
    if (event.key === 'ArrowUp' || event.key === 'ArrowRight') next = base + amount;
    else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') next = base - amount;
    else if (event.key === 'PageUp') next = base + step * 10;
    else if (event.key === 'PageDown') next = base - step * 10;
    else if (event.key === 'Home') next = min;
    else if (event.key === 'End') next = max;
    if (next === null) return;
    event.preventDefault();
    const target = clampFinite(Number(next.toFixed(6)), min, max);
    keys.current.held.add(event.key);
    if (target === base) return;
    keys.current.handle ??= open(name, value);
    if (keys.current.handle?.preview(target)) keys.current.last = target;
    else keys.current.handle = null;
  };

  const finishEdit = (apply: boolean): void => {
    if (settledEdit.current) return;
    settledEdit.current = true;
    setEditing(false);
    if (!apply) return;
    const typed = evaluateNumberExpression(draft, value * 100);
    if (typed !== null) commitOnce(typed / 100);
  };

  const fill = mixerFill(value, min, max);
  const barStyle: CSSProperties = { transform: `translateX(${fill.start * 100}%) scaleX(${fill.size})` };
  const diagonal = name[0] === name[1];
  const text = percentText(value);
  const hint = `Double-click to reset to ${percentText(defaultValue)}%`;

  return (
    <div className="relative" onDoubleClick={() => { settledEdit.current = true; setEditing(false); commitOnce(defaultValue); }} title={hint}>
      <div
        aria-label={`${output} output from ${source.name}`}
        aria-valuemax={max}
        aria-valuemin={min}
        aria-valuenow={value}
        aria-valuetext={`${text} percent`}
        className={clsx(
          'focus-ring relative flex h-8 touch-none select-none items-center justify-end overflow-hidden rounded border px-1.5 text-[11px] tabular-nums [@media(pointer:coarse)]:min-h-[44px]',
          editing ? 'invisible' : 'cursor-ew-resize',
          diagonal ? 'border-strong bg-control-fill' : 'border-control bg-inset',
          active ? 'border-accent shadow-[0_0_0_3px_var(--accent-surface)]' : '',
          reduced ? '' : 'transition-[transform,box-shadow,border-color] duration-150 ease-pro motion-reduce:transition-none',
          reduced || active ? '' : 'hover:-translate-y-px hover:shadow-[0_2px_8px_var(--accent-surface)] motion-reduce:hover:translate-y-0',
        )}
        data-cell={name}
        data-active={active ? '' : undefined}
        onBlur={() => endKeys()}
        onKeyDown={onKeyDown}
        onKeyUp={event => {
          keys.current.held.delete(event.key);
          if (keys.current.held.size === 0) endKeys();
        }}
        onPointerCancel={event => settleDrag(event, true)}
        onPointerDown={event => {
          if (event.button !== 0 || drag.current || editing) return;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          drag.current = { pointerId: event.pointerId, x: event.clientX, value, handle: null };
        }}
        onPointerMove={event => {
          const current = drag.current;
          if (!current || current.pointerId !== event.pointerId) return;
          const dx = event.clientX - current.x;
          if (!current.handle) {
            if (!isScrubGesture(dx, 0)) return;
            current.handle = open(name, current.value);
            if (!current.handle) { drag.current = null; return; }
            setActive(true);
          }
          event.preventDefault();
          const next = scrubValue(current.value, dx, { min, max, step, pixelsPerStep: 1 }, { shift: event.shiftKey, alt: event.altKey });
          if (!current.handle.preview(next)) { drag.current = null; setActive(false); }
        }}
        onPointerUp={event => settleDrag(event, false)}
        onLostPointerCapture={event => settleDrag(event, false)}
        role="slider"
        tabIndex={0}
      >
        <span aria-hidden="true" className={clsx('pointer-events-none absolute inset-0 origin-left', source.wash, reduced ? '' : 'transition-transform duration-150 ease-pro motion-reduce:transition-none')}
          style={{ ...barStyle, opacity: 0.2 }} />
        <span aria-hidden="true" className={clsx('pointer-events-none absolute inset-x-0 bottom-0 h-0.5 origin-left', source.wash, reduced ? '' : 'transition-transform duration-150 ease-pro motion-reduce:transition-none')}
          data-fill={name} style={barStyle} />
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px bg-strong opacity-60" style={{ left: `${fill.zero * 100}%` }} />
        <span aria-hidden="true" className="numeric pointer-events-none relative text-primary">{text}%</span>
      </div>
      {editing ? (
        <input
          aria-label={`${output} output from ${source.name}, percent`}
          className="numeric focus-ring absolute inset-0 w-full rounded border border-accent bg-input px-1.5 text-right text-[11px] text-primary"
          inputMode="text"
          onBlur={() => finishEdit(true)}
          onChange={event => setDraft(event.target.value)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') { event.preventDefault(); finishEdit(true); }
            else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finishEdit(false); }
          }}
          ref={fieldRef}
          value={draft}
        />
      ) : null}
    </div>
  );
}

/**
 * A 3x3 channel mixer: rows are the output channels, columns the source channels. Every weight is a tile you can scrub,
 * step from the keyboard or click to type (percent; "*2" and "+10" read against the current value).
 */
export function ChannelMixerMatrix({ label, values, min, max, step, defaultValues, onChange, createGesture }: ChannelMixerMatrixProps) {
  const reduced = useSyncExternalStore(subscribeReducedMotion, reducedMotionNow, () => false);
  const open = (name: ChannelMixerCell, start: number): EffectGesture<number> | null => {
    if (createGesture) return createGesture(name);
    return { preview: next => { onChange(name, next); return true; }, commit: () => true, cancel: () => { onChange(name, start); return true; } };
  };

  return (
    <div aria-label={label} className="space-y-1" data-reduced-motion={reduced ? '' : undefined} role="group">
      <div className="grid grid-cols-[2.5rem_repeat(3,minmax(0,1fr))_2.75rem] items-center gap-1 text-[10px] text-muted">
        <span aria-hidden="true" />
        {CHANNELS.map(source => (
          <span className="flex items-center justify-end gap-1 pr-1.5" key={source.key}>
            <span aria-hidden="true" className={clsx('inline-block size-1.5 shrink-0 rounded-full', source.wash)} />
            {source.name}
          </span>
        ))}
        <span className="text-right">Total</span>
      </div>
      {CHANNELS.map(output => {
        const cells = CHANNELS.map(source => (output.key + source.key) as ChannelMixerCell);
        const sum = cells.reduce((total, cell) => total + values[cell], 0);
        const off = Math.abs(sum - 1) > SUM_TOLERANCE;
        return (
          <div className="grid grid-cols-[2.5rem_repeat(3,minmax(0,1fr))_2.75rem] items-center gap-1" data-row={output.key} key={output.key}>
            <span className="flex items-center gap-1 text-[11px] text-secondary">
              <span aria-hidden="true" className={clsx('inline-block size-1.5 shrink-0 rounded-full', output.wash)} />
              {output.name}
            </span>
            {cells.map((cell, index) => (
              <MixerCell defaultValue={defaultFor(cell, defaultValues)} key={cell} max={max} min={min} name={cell}
                open={open} output={output.name} reduced={reduced} source={CHANNELS[index]} step={step} value={values[cell]} />
            ))}
            <span className={clsx('numeric flex items-center justify-end gap-0.5 rounded px-1 text-[11px]',
              off ? 'bg-warn-surface text-warn' : 'text-muted')} data-sum={output.key} data-warn={off ? '' : undefined}
              title={off ? 'Row total is not 100%, so this channel gets brighter or darker' : undefined}>
              {off ? <TriangleAlert aria-hidden="true" className="shrink-0" size={11} strokeWidth={1.5} /> : null}
              <span className="sr-only">{output.name} output total </span>
              {percentText(sum)}%
            </span>
          </div>
        );
      })}
    </div>
  );
}
