import { useId, useRef, useState } from 'react';
import type { TextFormatSummary, TextRunFormatChange } from '@/lib/text/textRunFormatting';
import { FontBrowser } from '@/ui/panels/FontBrowser';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { ColorSwatch } from '@/ui/primitives/ColorSwatch';
import { DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails } from '@/ui/primitives/dialogParts';
import { DRAFT_ACTIVE_ATTRIBUTE } from '@/ui/primitives/draftInput';
import { Select } from '@/ui/primitives/Select';
import { Slider } from '@/ui/primitives/Slider';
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
        <Slider
          ariaLabel={`${labels[field]} slider`}
          disabled={disabled || draft.defaults || value === null}
          label={labels[field]}
          max={bounds.max}
          min={bounds.min}
          onChange={next => setDraft(previous => ({ ...previous, [field]: String(next) }))}
          origin={bounds.min < 0 && bounds.max > 0 ? 0 : undefined}
          step={bounds.step}
          value={sliderValue}
        />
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
