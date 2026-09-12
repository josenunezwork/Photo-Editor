import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

import { resolveNumericDraft } from './draftInput';
import { NumberInput, type NumberInputProps } from './NumberInput';

export interface DraftNumberInputProps extends Omit<NumberInputProps, 'onChange' | 'value'> {
  onCommit: (value: number) => void;
  value: number;
}

/**
 * A {@link NumberInput} that buffers keystrokes locally and commits once on
 * blur/Enter. Typing a multi-character value (e.g. `-120`) produces a single
 * store call — and therefore a single undo entry — instead of one per keystroke.
 * Escape reverts to the committed value. Commits are skipped when the parsed
 * value is unchanged.
 */
export function DraftNumberInput({ onCommit, value, ...rest }: DraftNumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelledRef = useRef(false);

  // A disabled NumberInput can replace its input with an accessible readout.
  // Cancel the local edit before that replacement so re-enabling cannot revive
  // an edit that never received its normal blur event.
  useEffect(() => {
    if (rest.disabled) {
      cancelledRef.current = false;
      setDraft(null);
    }
  }, [rest.disabled]);

  const handleBlur = () => {
    if (cancelledRef.current) {
      cancelledRef.current = false;
      setDraft(null);
      return;
    }

    const next = resolveNumericDraft(draft, value);
    setDraft(null);
    if (next !== null) {
      onCommit(next);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      event.currentTarget.blur();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelledRef.current = true;
      event.currentTarget.blur();
    }
  };

  return (
    <NumberInput
      {...rest}
      onBlur={handleBlur}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onKeyDown={handleKeyDown}
      value={draft ?? value}
    />
  );
}
