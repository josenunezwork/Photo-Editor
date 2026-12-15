import { useId, useRef, useState } from 'react';
import type { TextFormatSummary, TextRunFormatChange } from '@/lib/text/textRunFormatting';
import { FontBrowser } from '@/ui/panels/FontBrowser';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { Select } from '@/ui/primitives/Select';
import { DRAFT_ACTIVE_ATTRIBUTE } from '@/ui/primitives/draftInput';
import { TEXT_FORMAT_COPY as COPY } from './textFormatCopy';
import {
  EMPTY_TEXT_FORMAT_DRAFT, TEXT_FORMAT_NUMBERS, isTextFormatInvalid, textFormatChange, type TextFormatField, type TextFormatNumber,
} from './textFormatModel';

const SET_OPTIONS = [{ value: 'unchanged', label: COPY.unchanged }, { value: 'set', label: COPY.set }];
const controlClass = 'focus-ring min-h-8 min-w-0 w-full rounded border border-control bg-input px-2 py-1 text-[12px] text-primary hover:bg-hover disabled:opacity-50 [@media(pointer:coarse)]:min-h-[44px]';
const buttonClass = 'focus-ring min-h-8 rounded border border-control px-2 py-1 text-[12px] text-primary hover:bg-hover aria-disabled:opacity-50 [@media(pointer:coarse)]:min-h-[44px]';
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
    return <div className="space-y-1" key={field}>
      <label className="text-[12px] text-primary" htmlFor={`${id}-${field}`}>{labels[field]}</label>
      <p className="text-[11px] text-secondary" id={`${id}-${field}-current`}>{current(summaryValue)}</p>
      <div className="grid grid-cols-2 gap-2">
        <Select disabled={disabled || draft.defaults} describedBy={field === 'fontStretch' ? `${id}-${field}-help` : undefined} label={COPY.action(labels[field])}
          onChange={next => setDraft(previous => ({ ...previous, [field]: next === 'unchanged' ? null : String(initial) }))}
          options={SET_OPTIONS} value={value === null ? 'unchanged' : 'set'} />
        <input {...invalidProps(field, `${id}-${field}-current ${id}-${field}-range${field === 'fontStretch' ? ` ${id}-${field}-help` : ''}`)} className={controlClass}
          disabled={value === null} id={`${id}-${field}`} max={bounds.max} min={bounds.min}
          onChange={event => setDraft(previous => ({ ...previous, [field]: event.target.value }))}
          step={bounds.step} type="number" value={value ?? ''} />
      </div>
      <p className="text-[10px] text-secondary" id={`${id}-${field}-range`}>{COPY.range(bounds.min, bounds.max)}</p>
      {field === 'fontStretch' ? <p className="text-[11px] leading-5 text-secondary" id={`${id}-${field}-help`}>{COPY.widthHelp}</p> : null}
      {field === 'fontWeight' ? <div className="flex flex-wrap gap-2">
        <button className={buttonClass} onClick={() => setDraft(previous => ({ ...previous, fontWeight: '400' }))} type="button">{COPY.regular}</button>
        <button className={buttonClass} onClick={() => setDraft(previous => ({ ...previous, fontWeight: '700' }))} type="button">{COPY.bold}</button>
      </div> : null}
    </div>;
  };
  return <form className="mt-3 space-y-3" noValidate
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
    <fieldset className="space-y-3" disabled={disabled}>
      <Checkbox checked={draft.defaults} label={COPY.defaults} rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11"
        onChange={event => setDraft(previous => ({ ...previous, defaults: event.target.checked }))} />
      <p className="text-[11px] leading-5 text-secondary">{COPY.defaultsHelp}</p>
      <fieldset className="space-y-3 disabled:opacity-50" disabled={draft.defaults}>
        <div className="space-y-1">
          <span className="text-[12px] text-primary">{COPY.font}</span>
          <p className="break-words text-[11px] text-secondary">{current(summary.fontFamily)}</p>
          <Select disabled={disabled || draft.defaults} describedBy={invalidField === 'fontFamily' ? validationId : undefined} invalid={invalidField === 'fontFamily'} label={COPY.action(COPY.font)}
            onChange={next => setDraft(previous => ({ ...previous, fontFamily: next === 'unchanged' ? null : summary.fontFamily ?? 'sans-serif' }))}
            options={SET_OPTIONS} value={draft.fontFamily === null ? 'unchanged' : 'set'} />
          {draft.fontFamily !== null ? <FontBrowser disabled={disabled || draft.defaults} value={draft.fontFamily}
            onChange={fontFamily => setDraft(previous => ({ ...previous, fontFamily }))} /> : null}
        </div>
        <div className="space-y-1">
          <label className="text-[12px] text-primary" htmlFor={`${id}-color`}>{COPY.color}</label>
          <p className="text-[11px] text-secondary">{current(summary.color)}</p>
          <div className="grid grid-cols-2 gap-2">
            <Select disabled={disabled || draft.defaults} label={COPY.action(COPY.color)} options={SET_OPTIONS} value={draft.color === null ? 'unchanged' : 'set'}
              onChange={next => setDraft(previous => ({ ...previous, color: next === 'unchanged' ? null : /^#[0-9a-f]{6}$/i.test(summary.color ?? '') ? summary.color : '#000000' }))} />
            <input {...invalidProps('color', `${id}-color-help`)} className={controlClass} disabled={draft.color === null}
              id={`${id}-color`} onChange={event => setDraft(previous => ({ ...previous, color: event.target.value }))}
              type="text" value={draft.color ?? ''} />
          </div>
          <p className="text-[11px] text-secondary" id={`${id}-color-help`}>{COPY.colorHelp}</p>
        </div>
        {numericRow('fontSize')}
        {numericRow('fontWeight')}
        <div className="space-y-1">
          <span className="text-[12px] text-primary">{COPY.italic}</span>
          <p className="text-[11px] text-secondary">{current(summary.italic)}</p>
          <Select disabled={disabled || draft.defaults} label={COPY.italic} value={draft.italic === null ? 'unchanged' : draft.italic ? 'on' : 'off'}
            onChange={next => setDraft(previous => ({ ...previous, italic: next === 'unchanged' ? null : next === 'on' }))}
            options={[{ value: 'unchanged', label: COPY.unchanged }, { value: 'on', label: COPY.on }, { value: 'off', label: COPY.off }]} />
        </div>
        {numericRow('fontStretch')}
        {numericRow('letterSpacing')}
      </fieldset>
    </fieldset>
    <p className="text-[11px] text-secondary" id={validationId} role="status">
      {disabled ? '' : invalidField !== null ? invalidMessage(invalidField) : change === 'empty' ? COPY.noChanges : ''}
    </p>
    <button aria-describedby={validationId} aria-disabled={disabled || applicable === null}
      className={buttonClass + ' border-action-border bg-action text-white hover:bg-action-hover'} type="submit">{COPY.apply}</button>
  </form>;
}
