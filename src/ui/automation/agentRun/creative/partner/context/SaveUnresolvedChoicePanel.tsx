import { useId, type ReactNode } from 'react';
import type { ProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import type { CreativeAssignmentActionAvailabilityV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS, ASK_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { TEXT_AREA_CLASS } from '@/ui/primitives/textFieldClass';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { CONTEXT_COPY as COPY } from './contextCopy';

const TEXTAREA_CLASS = TEXT_AREA_CLASS.panel + ' min-h-7';

export function SaveUnresolvedChoicePanel({ payload, availability, pending, feedback, onTextChange, onSave, onCancel }: {
  readonly payload: Extract<ProjectContextPayloadV1, { kind: 'unresolved-choice' }>;
  readonly availability: CreativeAssignmentActionAvailabilityV1;
  readonly pending: boolean;
  readonly feedback?: ReactNode;
  readonly onTextChange: (text: string) => void;
  readonly onSave: (payload: Extract<ProjectContextPayloadV1, { kind: 'unresolved-choice' }>) => void;
  readonly onCancel: () => void;
}) {
  const id = useId();
  const valid = parseProjectContextPayloadV1(payload) !== null;
  const enabled = availability.enabled && !pending && valid;
  return <form aria-label={COPY.saveNote} className="space-y-3" onSubmit={event => { event.preventDefault(); if (enabled) onSave(payload); }}>
    <label htmlFor={id} className="block space-y-1 text-[12px] text-primary"><span>{COPY.note}</span>
      <textarea id={id} className={TEXTAREA_CLASS} value={payload.text} readOnly={pending}
        onChange={event => { if (!pending) onTextChange(event.target.value); }} /></label>
    <p className="text-[12px] text-secondary">{COPY.noteMeaning}</p>
    {!valid && <p className="text-[12px] text-secondary">{COPY.invalidChoice}</p>}
    {!availability.enabled && <p className="text-[12px] text-secondary">{ASK_REFUSAL_COPY[availability.reason]}</p>}
    {feedback}
    <div className="flex flex-wrap gap-2"><button type="submit" className={ASK_PRIMARY_CLASS} disabled={!enabled}><SteadyLabel busy={pending} rest={COPY.save} working={COPY.pending} /></button>
      <button type="button" className={ASK_CONTROL_CLASS} disabled={pending} onClick={() => { if (!pending) onCancel(); }}>{COPY.cancel}</button></div>
  </form>;
}
