import type { MouseEvent } from 'react';
import type { ProcedureSkillVersionV1 } from '@/lib/automation/project/memory';
import type { ProcedureSkillDraftRow } from './procedureSkillDraftModel';
import {
  PROCEDURE_SKILL_DRAFT_COPY as copy,
  procedureSkillChangesCopy,
  procedureSkillParameterLabel,
  procedureSkillResetLabel,
  procedureSkillSwitchCopy,
  procedureSkillValueCopy,
} from './procedureSkillLibraryCopy';

const buttonClass = 'focus-ring min-h-11 rounded border border-[var(--border-control)] px-3 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 aria-disabled:opacity-50';

export function ProcedureSkillSwitchReview({ target, onKeep, onSwitch }: {
  readonly target: ProcedureSkillVersionV1 | null;
  readonly onKeep: (event: MouseEvent<HTMLButtonElement>) => void;
  readonly onSwitch: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  return <div role="group" aria-label={copy.switchTitle} className="space-y-2 rounded border border-[var(--warn-border)] bg-[var(--warn-surface)] p-3">
    <p role="status" className="text-xs text-[var(--text-primary)]">{procedureSkillSwitchCopy(target)}</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={buttonClass} onClick={onKeep}>{copy.keep}</button>
      <button type="button" className={buttonClass} onClick={onSwitch} disabled={!target}>{copy.discard}</button>
    </div>
  </div>;
}

export function ProcedureSkillDraftReview({ rows, onReset }: {
  readonly rows: readonly ProcedureSkillDraftRow[];
  readonly onReset: (key?: string) => void;
}) {
  const changed = rows.filter((row) => row.changed);
  const invalid = rows.filter((row) => row.invalid).length;
  return <div data-procedure-draft-review className="space-y-2 rounded border border-[var(--border)] bg-[var(--bg-panel)] p-2">
    <p role="status" className="text-xs text-[var(--text-secondary)]">{changed.length ? procedureSkillChangesCopy(changed.length, invalid) : copy.unchanged}</p>
    {changed.length > 0 && <ul className="space-y-2">
      {changed.map((row) => <li key={row.slot.key} className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2 text-xs">
        <div className="min-w-0 flex-1 break-words text-[var(--text-secondary)]">
          <p className="text-[var(--text-primary)]">{procedureSkillParameterLabel(row.slot)}</p>
          <p>{copy.saved}: {procedureSkillValueCopy(row.saved)}</p>
          <p>{copy.draft}: {row.invalid ? (row.text || copy.blank) : procedureSkillValueCopy(row.value)}</p>
          {row.invalid && <p>{copy.invalid}</p>}
        </div>
        <button type="button" className={buttonClass} aria-label={procedureSkillResetLabel(row.slot.label)} onClick={(event) => {
          // This row disappears on reset. Keep focus on the persistent reset control.
          const group = event.currentTarget.closest('[data-procedure-draft-review]');
          const target = group?.querySelector<HTMLButtonElement>('[data-reset-all]');
          if (document.activeElement === event.currentTarget) target?.focus({ preventScroll: true });
          onReset(row.slot.key);
        }}>{copy.reset}</button>
      </li>)}
    </ul>}
    <button data-reset-all type="button" className={buttonClass} aria-disabled={changed.length === 0} onClick={() => { if (changed.length) onReset(); }}>{copy.resetAll}</button>
  </div>;
}
