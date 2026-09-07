import { useId, type ReactNode } from 'react';
import type { ProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import type { CreativeAssignmentActionAvailabilityV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS, ASK_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CONTEXT_COPY as COPY, CONTEXT_FIELD_CLASS } from './contextCopy';

type PreferencePayload = Exclude<ProjectContextPayloadV1, { kind: 'direction' | 'unresolved-choice' }>;

export interface SavePreferencePanelProps {
  readonly payload: PreferencePayload;
  /** This selects an action; the project payload remains an inert prospective save. */
  readonly scope?: 'assignment' | 'project';
  readonly onScopeChange: (scope: 'assignment' | 'project') => void;
  readonly comparison: ReactNode;
  readonly availability: CreativeAssignmentActionAvailabilityV1;
  readonly projectAvailability?: CreativeAssignmentActionAvailabilityV1;
  readonly pending: boolean;
  readonly feedback?: ReactNode;
  readonly onWrittenTextChange: (text: string) => void;
  /** Uses the host's current live choice, never this prospective project record. */
  readonly onUseForEdit: () => void;
  readonly onSaveProject: (payload: PreferencePayload) => void;
  readonly onCancel: () => void;
}

export function SavePreferencePanel({ payload, scope = 'assignment', onScopeChange, comparison, availability, projectAvailability = availability, pending, feedback,
  onWrittenTextChange, onUseForEdit, onSaveProject, onCancel }: SavePreferencePanelProps) {
  const id = useId();
  const valid = parseProjectContextPayloadV1(payload) !== null;
  const activeAvailability = scope === 'project' ? projectAvailability : availability;
  const enabled = !pending && activeAvailability.enabled && valid;
  const title = payload.kind === 'veto' ? COPY.saveVeto : COPY.saveChoice;
  return <form aria-label={title} className="space-y-3" onSubmit={event => {
    event.preventDefault(); if (!enabled) return;
    if (scope === 'project') onSaveProject(payload); else onUseForEdit();
  }}>
    <h3 className="text-[13px] font-medium text-primary">{title}</h3>
    {comparison}
    <p className="text-[12px] text-secondary">{payload.origin === 'compared' ? COPY.comparedMeaning : COPY.writtenMeaning}</p>
    {payload.origin === 'written' ? <label htmlFor={`${id}-text`} className="block space-y-1 text-[12px] text-primary"><span>{COPY.writtenIntention}</span>
      <textarea id={`${id}-text`} className={CONTEXT_FIELD_CLASS} value={payload.text} readOnly={pending}
        onChange={event => { if (!pending) onWrittenTextChange(event.target.value); }} /></label>
      : <p className="text-[12px] text-secondary">{COPY.temperature}</p>}
    <fieldset disabled={pending} className="text-[12px] text-primary"><legend>{COPY.scope}</legend>
      <label className="flex min-h-11 items-center gap-2"><input type="radio" name={`${id}-scope`} checked={scope === 'assignment'}
        onChange={() => { if (!pending) onScopeChange('assignment'); }} />{COPY.thisEdit}</label>
      <label className="flex min-h-11 items-center gap-2"><input type="radio" name={`${id}-scope`} checked={scope === 'project'}
        onChange={() => { if (!pending) onScopeChange('project'); }} />{COPY.thisProject}</label>
    </fieldset>
    <p className="text-[12px] text-secondary">{scope === 'project' ? COPY.projectMeaning : COPY.editMeaning}</p>
    {!valid && <p className="text-[12px] text-secondary">{COPY.invalidChoice}</p>}
    {!activeAvailability.enabled && <p className="text-[12px] text-secondary">{ASK_REFUSAL_COPY[activeAvailability.reason]}</p>}
    {feedback}
    <div className="flex flex-wrap gap-2"><button type="submit" className={ASK_PRIMARY_CLASS} disabled={!enabled}>{pending ? COPY.pending : scope === 'project' ? COPY.save : COPY.useForEdit}</button>
      <button type="button" className={ASK_CONTROL_CLASS} disabled={pending} onClick={() => { if (!pending) onCancel(); }}>{COPY.cancel}</button></div>
  </form>;
}
