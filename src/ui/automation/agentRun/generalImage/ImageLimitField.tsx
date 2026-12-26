import { useEffect, useRef, useState } from 'react';
import { FIELD_CLASS, FIELD_FIGURE_CLASS } from '@/ui/primitives/textFieldClass';
import { generalImageMoney } from './generalImageMoney';

function formatEditableImageLimit(micros: number): string {
  const clamped = Math.max(0, Math.round(Number.isFinite(micros) ? micros : 0));
  return clamped % 10_000 === 0
    ? (clamped / 1_000_000).toFixed(2)
    : (clamped / 1_000_000).toFixed(3);
}

function parseImageLimitMicros(raw: string): number {
  const cleaned = raw.replace(/[$,\s]/g, '');
  if (!cleaned) return 0;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.min(100_000_000, Math.max(0, Math.round(parsed * 1_000_000)));
}

/** The image limit on a send card: reads as money, and takes a plain number while it is being typed. */
export function ImageLimitField({ id, label, micros, tooLow, disabled, onChange }: Readonly<{
  id: string;
  label: string;
  micros: number;
  tooLow: boolean;
  disabled: boolean;
  onChange?: (micros: number) => void;
}>) {
  const [editingLimit, setEditingLimit] = useState(false);
  const [limitDraft, setLimitDraft] = useState('');
  const limitInputRef = useRef<HTMLInputElement | null>(null);
  const selectLimitAfterFocusRef = useRef(false);
  useEffect(() => {
    if (editingLimit && selectLimitAfterFocusRef.current) {
      limitInputRef.current?.select();
    }
  }, [editingLimit]);
  return <label className="flex w-fit shrink-0 items-center gap-1.5 text-[11px] text-secondary" htmlFor={id}>
    {label}
    <input
      ref={limitInputRef}
      id={id}
      aria-invalid={tooLow || undefined}
      className={FIELD_CLASS.panel + FIELD_FIGURE_CLASS + ' ask-focus-ring w-[5.5rem]'}
      type="text"
      inputMode="decimal"
      value={editingLimit ? limitDraft : generalImageMoney(micros, 'left')}
      disabled={disabled}
      onFocus={() => {
        selectLimitAfterFocusRef.current = true;
        setEditingLimit(true);
        setLimitDraft(formatEditableImageLimit(micros));
      }}
      onMouseUp={event => {
        if (!selectLimitAfterFocusRef.current) return;
        event.preventDefault();
        selectLimitAfterFocusRef.current = false;
        event.currentTarget.select();
      }}
      onKeyDown={() => {
        selectLimitAfterFocusRef.current = false;
      }}
      onBlur={() => {
        selectLimitAfterFocusRef.current = false;
        setEditingLimit(false);
      }}
      onChange={event => {
        const numeric = event.target.value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1');
        if (editingLimit) setLimitDraft(numeric);
        onChange?.(parseImageLimitMicros(numeric));
      }}
    />
  </label>;
}
