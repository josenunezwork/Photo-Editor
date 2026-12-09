import { useId, type ReactNode } from 'react';
import type { LibraryProjectBriefV1 } from '@/lib/library/types';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CONTEXT_COPY as COPY } from './contextCopy';

export type ProjectInstructionListV1 = 'keep' | 'avoid';
export type ProjectInstructionStatusV1 = 'unchanged' | 'too-long' | 'full' | 'failed' | 'saved';

export interface ProjectInstructionDiffPanelProps {
  readonly text: string;
  readonly list: ProjectInstructionListV1;
  readonly brief: LibraryProjectBriefV1 | null;
  readonly pending: boolean;
  readonly status: ProjectInstructionStatusV1 | null;
  readonly feedback?: ReactNode;
  readonly onListChange: (list: ProjectInstructionListV1) => void;
  readonly onSave: () => void;
  readonly onCancel: () => void;
}

const STATUS_COPY: Readonly<Record<ProjectInstructionStatusV1, string>> = {
  unchanged: COPY.instructionUnchanged, 'too-long': COPY.instructionTooLong,
  full: COPY.instructionFull, failed: COPY.instructionFailed, saved: COPY.instructionSaved,
};

/**
 * Shows the exact change this shortcut would make to the canonical standing
 * brief. It renders the current lines and the resulting lines; nothing is saved
 * until the person chooses to save, and the brief editor remains canonical.
 */
export function ProjectInstructionDiffPanel({ text, list, brief, pending, status, feedback,
  onListChange, onSave, onCancel }: ProjectInstructionDiffPanelProps) {
  const line = text.trim();
  const before = (list === 'keep' ? brief?.keep : brief?.avoid) ?? [];
  const duplicate = before.includes(line);
  const after = duplicate ? before : [...before, line];
  const effectiveStatus = status ?? (!pending && duplicate ? 'unchanged' : null);
  const statusId = useId();
  return <section aria-label={COPY.instructionTitle} className="space-y-2 rounded border border-border p-3" data-testid="project-instruction-diff">
    <p className="text-[13px] font-medium text-primary">{COPY.instructionTitle}</p>
    <p className="text-[12px] text-secondary">{COPY.instructionMeaning}</p>
    <fieldset className="space-y-1">
      <legend className="text-[12px] text-primary">{COPY.instructionList}</legend>
      {(['keep', 'avoid'] as const).map(option => <label key={option} className="flex min-h-7 [@media(pointer:coarse)]:min-h-11 items-center gap-2 text-[12px] text-primary">
        <input type="radio" name="project-instruction-list" value={option} checked={list === option} disabled={pending}
          onChange={() => onListChange(option)} />
        {option === 'keep' ? COPY.instructionKeep : COPY.instructionAvoid}
      </label>)}
    </fieldset>
    <div className="space-y-1">
      <p className="text-[12px] text-secondary">{COPY.instructionBefore}</p>
      <ul aria-label={COPY.instructionBefore} className="space-y-1">
        {before.map(item => <li key={item} className="whitespace-pre-wrap break-words text-[12px] text-primary">{item}</li>)}
      </ul>
    </div>
    <div className="space-y-1">
      <p className="text-[12px] text-secondary">{COPY.instructionAfter}</p>
      <ul aria-label={COPY.instructionAfter} className="space-y-1">
        {after.map((item, index) => <li key={item} className="whitespace-pre-wrap break-words text-[12px] text-primary">
          {item}{!duplicate && index === after.length - 1 ? ` · ${COPY.instructionAdded}` : ''}</li>)}
      </ul>
    </div>
    {effectiveStatus && <p id={statusId} role="status" className="text-[12px] text-secondary">{STATUS_COPY[effectiveStatus]}</p>}
    {feedback}
    <div className="flex flex-wrap gap-2">
      <button type="button" aria-describedby={effectiveStatus ? statusId : undefined} className={ASK_PRIMARY_CLASS} disabled={pending || duplicate || line.length === 0}
        onClick={onSave}>{COPY.instructionSave}</button>
      <button type="button" className={ASK_CONTROL_CLASS} disabled={pending} onClick={onCancel}>{COPY.cancel}</button>
    </div>
  </section>;
}
