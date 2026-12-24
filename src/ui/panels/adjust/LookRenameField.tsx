import { useId, useLayoutEffect, useRef, useState } from 'react';

import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { LOOK_LIST_COPY, lookRenameLabel } from './lookListCopy';

interface LookRenameFieldProps {
  readonly label: string;
  /** Returns what went wrong, or null when the field is done. */
  readonly onCommit: (label: string, refocus: boolean) => string | null;
  readonly onCancel: () => void;
}

/** Takes the look's place in the grid. Enter or leaving saves, Esc keeps the old name. */
export function LookRenameField({ label, onCancel, onCommit }: LookRenameFieldProps) {
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const settledRef = useRef(false);
  const [draft, setDraft] = useState(label);
  const [error, setError] = useState<string | null>(null);
  useLayoutEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);
  const cancel = () => {
    settledRef.current = true;
    onCancel();
  };
  const commit = (refocus: boolean) => {
    if (settledRef.current) return;
    const next = draft.trim();
    if (next === label || (!next && !refocus)) { cancel(); return; }
    // The commit unmounts this field, and the blur that follows must not commit again.
    settledRef.current = true;
    const problem = next ? onCommit(next, refocus) : LOOK_LIST_COPY.nameNeeded;
    if (!problem) return;
    settledRef.current = false;
    setError(problem);
  };

  return (
    <div className="col-span-full grid gap-1">
      <input aria-describedby={error ? errorId : undefined} aria-invalid={error !== null} aria-label={lookRenameLabel(label)}
        className={TEXT_FIELD_CLASS.panel} onBlur={() => commit(false)}
        onChange={(event) => { setDraft(event.currentTarget.value); setError(null); }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          if (event.key === 'Enter') { event.preventDefault(); commit(true); }
          if (event.key === 'Escape') { event.preventDefault(); cancel(); }
        }}
        ref={inputRef} value={draft} />
      {error ? <p className="text-[11px] leading-4 text-ai-error-raised" id={errorId} role="alert">{error}</p> : null}
    </div>
  );
}
