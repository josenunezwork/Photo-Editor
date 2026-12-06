import { useCallback, useEffect, useId, useRef } from 'react';
import type { CreativeAssignmentInvolvementV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { Select } from '@/ui/primitives/Select';
import { ASK_COPY, ASK_MODE_COPY, ASK_REFUSAL_COPY } from './askCopy';

export interface AskInvolvementControlProps {
  readonly involvement: CreativeAssignmentViewV1['involvement'];
  readonly availability: CreativeAssignmentViewV1['actions']['set-involvement'];
  readonly onChange: (mode: CreativeAssignmentInvolvementV1) => void;
}

export function AskInvolvementControl({ involvement, availability, onChange }: AskInvolvementControlProps) {
  const id = useId();
  const options = [...new Set(involvement.qualified)];
  // F6-4 — a disabled select names its refusal as well as its meaning. The `Select` primitive has no describedby
  // prop, so the relationship is set on its trigger button. Both ids are rendered below whenever this is a select
  // (the refusal exactly when it is disabled), so at or below `ASK_SHORT_CHROME_MAX_HEIGHT`, where the header's
  // compaction takes every <p> here `sr-only`, a greyed control still carries its reason.
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const describedBy = availability.enabled ? `${id}-meaning` : `${id}-meaning ${id}-refusal`;
  const bindTrigger = useCallback((node: HTMLButtonElement | null) => { triggerRef.current = node; }, []);
  useEffect(() => { triggerRef.current?.setAttribute('aria-describedby', describedBy); });
  if (options.length === 0) return null;
  return <div className="grid min-w-0 gap-1">
    {options.length > 1 ? <Select label={ASK_COPY.involvement} value={involvement.selected} className="w-full"
      disabled={!availability.enabled} triggerRef={bindTrigger}
      options={[
        ...(!options.includes(involvement.selected) ? [{ value: involvement.selected, label: ASK_MODE_COPY[involvement.selected].label, disabled: true }] : []),
        ...options.map(mode => ({ value: mode, label: ASK_MODE_COPY[mode].label })),
      ]}
      onChange={value => {
        const selected = options.find(mode => mode === value);
        if (selected && availability.enabled) onChange(selected);
      }} /> : <p className="text-[12px] text-secondary">{ASK_MODE_COPY[involvement.effective].label}</p>}
    <p id={`${id}-meaning`} className="text-[11px] leading-4 text-secondary">
      {involvement.pending ? ASK_COPY.pendingMode : ASK_MODE_COPY[involvement.effective].description}
      {involvement.selected === 'finish-draft' ? ` ${ASK_COPY.finishMeaning}` : ''}
    </p>
    {!availability.enabled && options.length > 1 ? <p id={`${id}-refusal`} className="text-[11px] leading-4 text-secondary">{ASK_REFUSAL_COPY[availability.reason]}</p> : null}
  </div>;
}
