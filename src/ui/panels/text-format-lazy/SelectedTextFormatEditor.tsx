import { useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { TextFormatSummary, TextRunFormatChange } from '@/lib/text/textRunFormatting';
import { FontBrowser } from '@/ui/panels/FontBrowser';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { ColorSwatch } from '@/ui/primitives/ColorSwatch';
import { DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails } from '@/ui/primitives/dialogParts';
import { DRAFT_ACTIVE_ATTRIBUTE } from '@/ui/primitives/draftInput';
import { Select } from '@/ui/primitives/Select';
import { TEXT_FORMAT_COPY as COPY } from './textFormatCopy';
import {
  EMPTY_TEXT_FORMAT_DRAFT, TEXT_FORMAT_NUMBERS, isTextFormatInvalid, textFormatChange, type TextFormatField, type TextFormatNumber,
} from './textFormatModel';

const SET_OPTIONS = [{ value: 'unchanged', label: COPY.unchanged }, { value: 'set', label: COPY.set }];
const FIELD_CLASS =
  'focus-ring h-8 min-w-0 w-full rounded bg-elevated px-2 text-[12px] text-primary shadow-[inset_0_0_0_1px_var(--hairline)] transition-colors duration-150 ease-pro hover:bg-control-fill-hover disabled:cursor-not-allowed disabled:opacity-40 aria-[invalid=true]:shadow-[inset_0_0_0_1.5px_var(--danger)] [@media(pointer:coarse)]:min-h-11';
const PRESET_PILL_BASE =
  'focus-ring min-h-6 rounded px-2 text-[11px] font-medium transition-colors duration-150 ease-pro active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 [@media(pointer:coarse)]:min-h-11';
const SUBMIT_REASON_CLASS =
  'aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-action aria-disabled:hover:ring-0 aria-disabled:active:scale-100';
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const labels = { fontSize: COPY.size, fontWeight: COPY.weight, fontStretch: COPY.width, letterSpacing: COPY.tracking };
const messageLabels: Record<TextFormatField, string> = {
  fontFamily: COPY.font, color: COPY.color, fontSize: COPY.size, fontWeight: COPY.weight, fontStretch: COPY.widthShort, letterSpacing: COPY.tracking,
};

const SCRUB_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End']);
const GLYPH_TILE = 'pointer-events-none relative grid h-8 w-10 shrink-0 place-items-center overflow-hidden rounded bg-elevated text-primary shadow-[inset_0_0_0_1px_var(--hairline)]';
const GLYPH_EASE = 'transition-[font-size,font-weight,transform] duration-150 ease-pro motion-reduce:transition-none';

const snapScrub = (value: number, min: number, max: number, step: number): number => {
  const next = min + Math.round((value - min) / step) * step;
  return Number(Math.min(max, Math.max(min, next)).toFixed(6));
};

/** A 16-unit-grid picture of what the number does: size and weight and width act on an "Aa", tracking spreads three letters. */
function TextFormatGlyph({ field, value }: { readonly field: TextFormatNumber; readonly value: number }) {
  const { min, max } = TEXT_FORMAT_NUMBERS[field];
  if (field === 'letterSpacing') {
    // Letters never touch at 0 (7 units apart for a 4-unit letter); negatives squeeze toward overlap, positives open up.
    const spread = value < 0 ? 7 + value * 0.2 : 7 + value * 0.07;
    return <span aria-hidden="true" className={GLYPH_TILE} data-glyph={field}>
      <svg className="h-4 w-8" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" viewBox="0 0 32 16">
        {[-1, 0, 1].map(slot => <path className={'motion-reduce:transition-none transition-transform duration-150 ease-pro'}
          d="M-2 12 L0 4 L2 12 M-1 9.5 H1" key={slot} style={{ transform: `translate(${16 + slot * spread}px, 0)` }} />)}
      </svg>
    </span>;
  }
  // Size runs on a log curve so 6 to 400 px reads evenly; the glyph itself stays inside its 32-unit tile.
  const sizeT = Math.log(value / min) / Math.log(max / min);
  const style = field === 'fontSize' ? { fontSize: `${(8 + sizeT * 18).toFixed(1)}px` }
    : field === 'fontWeight' ? { fontSize: '22px', fontWeight: Math.round(Math.min(900, Math.max(100, value)) / 100) * 100 }
      : { fontSize: '22px', transform: `scaleX(${Math.min(1.5, Math.max(0.5, value / 100)).toFixed(2)})` };
  return <span aria-hidden="true" className={GLYPH_TILE} data-glyph={field}>
    <span className={'font-sans leading-none ' + GLYPH_EASE} style={style}>Aa</span>
  </span>;
}

/**
 * The text-format number scrub: a glyph that shows the effect, and a bar you press anywhere on or drag. It is still a
 * slider to assistive technology (same name, bounds, steps), and the number field beside it still takes an exact entry.
 */
function TextFormatScrub({ field, label, value, disabled, onChange }: {
  readonly field: TextFormatNumber;
  readonly label: string;
  readonly value: number;
  readonly disabled: boolean;
  readonly onChange: (value: number) => void;
}) {
  const { min, max, step } = TEXT_FORMAT_NUMBERS[field];
  const dragging = useRef(null as number | null);
  // Size is perceptual: a log scale puts the common 12 to 72 px range across most of the bar. Typed values stay exact.
  const logScale = field === 'fontSize';
  const toFraction = (v: number) => logScale ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min);
  const fromFraction = (t: number) => logScale ? min * Math.pow(max / min, t) : min + t * (max - min);
  const fraction = toFraction(value);
  const origin = min < 0 && max > 0 ? -min / (max - min) : 0;
  const from = Math.min(origin, fraction);
  const to = Math.max(origin, fraction);
  const at = (event: PointerEvent<HTMLDivElement>): number => {
    const box = event.currentTarget.getBoundingClientRect();
    const t = box.width > 0 ? (event.clientX - box.left) / box.width : 0;
    return snapScrub(fromFraction(Math.min(1, Math.max(0, t))), min, max, step);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled || !SCRUB_KEYS.has(event.key) || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    const unit = step * (event.shiftKey ? 10 : 1);
    const next = event.key === 'Home' ? min : event.key === 'End' ? max
      : event.key === 'PageUp' ? value + step * 10 : event.key === 'PageDown' ? value - step * 10
        : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? value - unit : value + unit;
    onChange(snapScrub(next, min, max, step));
  };
  return <div className={'flex items-center gap-2 ' + (disabled ? 'opacity-40' : '')} data-text-scrub={field}>
    <TextFormatGlyph field={field} value={value} />
    <div aria-disabled={disabled || undefined} aria-label={`${label} slider`} aria-valuemax={max} aria-valuemin={min} aria-valuenow={value}
      className="focus-ring relative h-8 min-w-0 flex-1 touch-none select-none overflow-hidden rounded bg-control-track [@media(pointer:fine)]:cursor-ew-resize aria-disabled:cursor-not-allowed"
      onKeyDown={onKeyDown}
      onPointerCancel={() => { dragging.current = null; }}
      onPointerDown={event => {
        if (disabled || event.button !== 0) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        dragging.current = event.pointerId;
        onChange(at(event));
      }}
      onPointerMove={event => { if (dragging.current === event.pointerId) onChange(at(event)); }}
      onPointerUp={event => { if (dragging.current === event.pointerId) { dragging.current = null; event.currentTarget.releasePointerCapture?.(event.pointerId); } }}
      role="slider" tabIndex={disabled ? -1 : 0}>
      <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 bg-accent opacity-25 transition-[left,width] duration-150 ease-pro motion-reduce:transition-none"
        data-scrub-fill={field} style={{ left: `${from * 100}%`, width: `${(to - from) * 100}%` }} />
      {origin > 0 ? <span aria-hidden="true" className="pointer-events-none absolute inset-y-1 w-px bg-strong opacity-60" style={{ left: `${origin * 100}%` }} /> : null}
      <span aria-hidden="true" className="pointer-events-none absolute inset-y-1 w-[3px] -translate-x-1/2 rounded-full bg-accent transition-[left] duration-150 ease-pro motion-reduce:transition-none"
        style={{ left: `${fraction * 100}%` }} />
    </div>
  </div>;
}

function invalidMessage(field: TextFormatField): string {
  const detail = field === 'color' ? COPY.colorInvalid : field === 'fontFamily' ? COPY.fontInvalid
    : COPY.inRange(TEXT_FORMAT_NUMBERS[field].min, TEXT_FORMAT_NUMBERS[field].max);
  return COPY.invalidField(messageLabels[field], detail);
}

export function SelectedTextFormatEditor({ summary, disabled, onApply }: {
  readonly summary: TextFormatSummary;
  readonly disabled: boolean;
  readonly onApply: (change: TextRunFormatChange) => void;
}) {
  const [draft, setDraft] = useState(EMPTY_TEXT_FORMAT_DRAFT);
  const composingRef = useRef(false);
  const id = useId();
  const change = textFormatChange(draft);
  const invalidField = isTextFormatInvalid(change) ? change.invalid : null;
  const applicable = typeof change === 'string' || isTextFormatInvalid(change) ? null : change;
  const validationId = `${id}-validation`;
  // The failing input carries aria-invalid and points at the status line that names it.
  const invalidProps = (field: TextFormatField, describedBy: string) => invalidField === field
    ? { 'aria-invalid': true as const, 'aria-describedby': `${describedBy} ${validationId}` }
    : { 'aria-describedby': describedBy };
  const current = (value: string | number | boolean | null) => COPY.current(value === null ? COPY.mixed
    : typeof value === 'boolean' ? value ? COPY.on : COPY.off : String(value));
  const numericRow = (field: TextFormatNumber) => {
    const bounds = TEXT_FORMAT_NUMBERS[field];
    const value = draft[field];
    const summaryValue = summary[field];
    const initial = summaryValue !== null && summaryValue >= bounds.min && summaryValue <= bounds.max ? summaryValue : bounds.fallback;
    const parsed = value !== null && value.trim() !== '' ? Number(value) : NaN;
    const sliderValue = Number.isFinite(parsed) ? Math.min(bounds.max, Math.max(bounds.min, parsed)) : initial;
    return <div className="space-y-1.5" key={field}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <label className="text-[12px] font-medium text-primary" htmlFor={`${id}-${field}`}>{labels[field]}</label>
        <div className="flex items-baseline gap-1.5 text-[11px] tabular-nums text-muted">
          <span id={`${id}-${field}-current`}>{current(summaryValue)}</span>
          <span aria-hidden="true">·</span>
          <span id={`${id}-${field}-range`}>{COPY.range(bounds.min, bounds.max)}</span>
        </div>
      </div>
      <div className="grid grid-cols-[152px_minmax(0,1fr)_64px] items-center gap-2">
        <Select className="whitespace-nowrap bg-elevated" disabled={disabled || draft.defaults} describedBy={field === 'fontStretch' ? `${id}-${field}-help` : undefined} label={COPY.action(labels[field])}
          onChange={next => setDraft(previous => ({ ...previous, [field]: next === 'unchanged' ? null : String(initial) }))}
          options={SET_OPTIONS} value={value === null ? 'unchanged' : 'set'} />
        <TextFormatScrub disabled={disabled || draft.defaults || value === null} field={field} label={labels[field]}
          onChange={next => setDraft(previous => ({ ...previous, [field]: String(next) }))} value={sliderValue} />
        <input {...invalidProps(field, `${id}-${field}-current ${id}-${field}-range${field === 'fontStretch' ? ` ${id}-${field}-help` : ''}`)}
          className={FIELD_CLASS + ' text-right tabular-nums'}
          disabled={value === null} id={`${id}-${field}`} max={bounds.max} min={bounds.min}
          onChange={event => setDraft(previous => ({ ...previous, [field]: event.target.value }))}
          step={bounds.step} type="number" value={value ?? ''} />
      </div>
      {field === 'fontStretch' ? <p className="text-[11px] leading-4 text-muted" id={`${id}-${field}-help`}>{COPY.widthHelp}</p> : null}
      {field === 'fontWeight' ? <div className="flex flex-wrap gap-1.5">
        <button className={PRESET_PILL_BASE + ' ' + (draft.fontWeight === '400'
          ? 'bg-accent-surface text-accent shadow-[inset_0_0_0_1px_var(--accent)]'
          : 'bg-elevated text-secondary shadow-[inset_0_0_0_1px_var(--hairline)] hover:bg-control-fill-hover hover:text-primary')}
          onClick={() => setDraft(previous => ({ ...previous, fontWeight: '400' }))} type="button">{COPY.regular}</button>
        <button className={PRESET_PILL_BASE + ' ' + (draft.fontWeight === '700'
          ? 'bg-accent-surface text-accent shadow-[inset_0_0_0_1px_var(--accent)]'
          : 'bg-elevated text-secondary shadow-[inset_0_0_0_1px_var(--hairline)] hover:bg-control-fill-hover hover:text-primary')}
          onClick={() => setDraft(previous => ({ ...previous, fontWeight: '700' }))} type="button">{COPY.bold}</button>
      </div> : null}
    </div>;
  };
  const validDraftColor = draft.color && HEX_COLOR.test(draft.color.trim()) ? draft.color.trim() : null;
  const validSummaryColor = summary.color && HEX_COLOR.test(summary.color) ? summary.color : null;

  return <form className="mt-2.5 space-y-2.5" noValidate
    onKeyDownCapture={event => {
      if ((event.key === 'Enter' || event.key === 'Escape')
        && (composingRef.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) {
        event.preventDefault(); event.stopPropagation();
      }
    }}
    onCompositionStartCapture={event => {
      composingRef.current = true;
      if (event.target instanceof Element) event.target.setAttribute(DRAFT_ACTIVE_ATTRIBUTE, 'true');
    }}
    onCompositionEndCapture={event => {
      composingRef.current = false;
      if (event.target instanceof Element) event.target.removeAttribute(DRAFT_ACTIVE_ATTRIBUTE);
    }}
    onSubmit={event => {
      event.preventDefault();
      if (!disabled && !composingRef.current && applicable) onApply(applicable);
    }}>
    <fieldset className="space-y-2.5" disabled={disabled}>
      <div className="rounded-floating bg-control-fill px-3 py-2">
        <Checkbox checked={draft.defaults} description={COPY.defaultsHelp} label={COPY.defaults} rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11"
          onChange={event => setDraft(previous => ({ ...previous, defaults: event.target.checked }))} />
      </div>

      <fieldset className="space-y-2.5 disabled:opacity-40" disabled={draft.defaults}>
        <div className="space-y-2.5 rounded-floating bg-control-fill p-2.5">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.font} &amp; {COPY.color}</div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[12px] font-medium text-primary">{COPY.font}</div>
                <div className="truncate text-[11px] text-muted" title={summary.fontFamily ?? COPY.mixed}>{current(summary.fontFamily)}</div>
              </div>
              <Select className="w-[152px] shrink-0 whitespace-nowrap bg-elevated" disabled={disabled || draft.defaults} describedBy={invalidField === 'fontFamily' ? validationId : undefined} invalid={invalidField === 'fontFamily'} label={COPY.action(COPY.font)}
                onChange={next => setDraft(previous => ({ ...previous, fontFamily: next === 'unchanged' ? null : summary.fontFamily ?? 'sans-serif' }))}
                options={SET_OPTIONS} value={draft.fontFamily === null ? 'unchanged' : 'set'} />
            </div>
            {draft.fontFamily !== null ? <FontBrowser disabled={disabled || draft.defaults} value={draft.fontFamily}
              onChange={fontFamily => setDraft(previous => ({ ...previous, fontFamily }))} /> : null}
          </div>

          <div className="space-y-1.5 border-t border-hairline pt-2">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <label className="text-[12px] font-medium text-primary" htmlFor={`${id}-color`}>{COPY.color}</label>
              <span className="inline-flex items-center gap-1.5 text-[11px] tabular-nums text-muted">
                {validSummaryColor ? <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full shadow-[inset_0_0_0_1px_var(--hairline)]" style={{ backgroundColor: validSummaryColor }} /> : null}
                {current(summary.color)}
              </span>
            </div>
            <div className="grid grid-cols-[152px_auto_minmax(0,1fr)] items-center gap-2">
              <Select className="whitespace-nowrap bg-elevated" disabled={disabled || draft.defaults} label={COPY.action(COPY.color)} options={SET_OPTIONS} value={draft.color === null ? 'unchanged' : 'set'}
                onChange={next => setDraft(previous => ({ ...previous, color: next === 'unchanged' ? null : validSummaryColor ?? '#000000' }))} />
              <ColorSwatch
                disabled={disabled || draft.defaults || draft.color === null}
                hideLabel
                label={`${COPY.color} swatch`}
                onChange={hex => setDraft(previous => ({ ...previous, color: hex }))}
                value={validDraftColor ?? validSummaryColor ?? '#000000'}
              />
              <input {...invalidProps('color', `${id}-color-help`)} className={FIELD_CLASS + ' tabular-nums'} disabled={draft.color === null}
                id={`${id}-color`} onChange={event => setDraft(previous => ({ ...previous, color: event.target.value }))}
                type="text" value={draft.color ?? ''} />
            </div>
            <span className="sr-only" id={`${id}-color-help`}>{COPY.colorHelp}</span>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-hairline pt-2">
            <div className="min-w-0">
              <div className="text-[12px] font-medium text-primary">{COPY.italic}</div>
              <div className="text-[11px] text-muted">{current(summary.italic)}</div>
            </div>
            <Select className="w-[152px] shrink-0 whitespace-nowrap bg-elevated" disabled={disabled || draft.defaults} label={COPY.italic} value={draft.italic === null ? 'unchanged' : draft.italic ? 'on' : 'off'}
              onChange={next => setDraft(previous => ({ ...previous, italic: next === 'unchanged' ? null : next === 'on' }))}
              options={[{ value: 'unchanged', label: COPY.unchanged }, { value: 'on', label: COPY.on }, { value: 'off', label: COPY.off }]} />
          </div>
        </div>

        <div className="space-y-2.5 rounded-floating bg-control-fill p-2.5">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.size} · {COPY.weight} · {COPY.tracking}</div>
          {numericRow('fontSize')}
          <div className="border-t border-hairline pt-2">{numericRow('fontWeight')}</div>
          <div className="border-t border-hairline pt-2">{numericRow('letterSpacing')}</div>
        </div>

        <DialogDetails summary={COPY.width}>
          <div className="rounded-floating bg-control-fill p-2.5">
            {numericRow('fontStretch')}
          </div>
        </DialogDetails>
      </fieldset>
    </fieldset>
    <p className={'min-h-4 text-[11px] leading-4 ' + (invalidField !== null ? 'font-medium text-danger' : 'text-muted')} id={validationId} role="status">
      {disabled ? '' : invalidField !== null ? invalidMessage(invalidField) : change === 'empty' ? COPY.noChanges : ''}
    </p>
    <button aria-describedby={validationId} aria-disabled={disabled || applicable === null}
      className={DIALOG_SUBMIT_BUTTON_CLASS + ' w-full ' + SUBMIT_REASON_CLASS} type="submit">{COPY.apply}</button>
  </form>;
}
