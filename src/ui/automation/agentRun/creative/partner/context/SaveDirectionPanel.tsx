import { useId, type ReactNode, type Ref } from 'react';
import type { ProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import type { CreativeAssignmentActionAvailabilityV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS, ASK_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { CONTEXT_COPY as COPY } from './contextCopy';

const FIELD_CLASS = 'control-field focus-ring h-7 [@media(pointer:coarse)]:h-11 w-full rounded border border-transparent bg-control-fill px-3 text-[12px] text-primary placeholder:text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover [@media(prefers-contrast:more)]:border-control';

export interface SaveDirectionPanelProps {
  readonly payload: Extract<ProjectContextPayloadV1, { kind: 'direction' }>;
  readonly previewUrl: string | null;
  readonly temperatureSelected: boolean;
  readonly availability: CreativeAssignmentActionAvailabilityV1;
  readonly pending: boolean;
  /** Host supplies feedback only after its authoritative storage outcome. */
  readonly feedback?: ReactNode;
  readonly onNameChange: (name: string) => void;
  readonly onTemperatureSelected: (selected: boolean) => void;
  readonly onSave: (payload: Extract<ProjectContextPayloadV1, { kind: 'direction' }>) => void;
  readonly onCancel: () => void;
  readonly nameInputRef?: Ref<HTMLInputElement>;
}

export function SaveDirectionPanel({ payload, previewUrl, temperatureSelected, availability, pending, feedback,
  onNameChange, onTemperatureSelected, onSave, onCancel, nameInputRef }: SaveDirectionPanelProps) {
  const id = useId();
  const valid = parseProjectContextPayloadV1(payload) !== null;
  const enabled = availability.enabled && !pending && valid && temperatureSelected && previewUrl !== null;
  return <form aria-label={COPY.saveDirection} className="space-y-3" onSubmit={event => { event.preventDefault(); if (enabled) onSave(payload); }}>
    <h3 className="text-[13px] font-medium text-primary">{COPY.saveDirection}</h3>
    {previewUrl ? <img src={previewUrl} alt={payload.name || COPY.saveDirection} className="max-h-44 max-w-full rounded-[6px] bg-input object-contain" />
      : <p className="text-[12px] text-secondary">{COPY.previewUnavailable}</p>}
    <label className="block space-y-1 text-[12px] text-primary" htmlFor={`${id}-name`}><span>{COPY.directionName}</span>
      <input id={`${id}-name`} ref={nameInputRef} className={FIELD_CLASS} value={payload.name} readOnly={pending}
        onChange={event => { if (!pending) onNameChange(event.target.value); }} /></label>
    <fieldset disabled={pending} className="text-[12px] text-primary"><legend>{COPY.properties}</legend>
      <Checkbox rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11" label={COPY.temperature} checked={temperatureSelected}
        onChange={event => { if (!pending) onTemperatureSelected(event.target.checked); }} /></fieldset>
    <p className="text-[12px] text-secondary">{COPY.directionMeaning}</p><p className="text-[12px] text-secondary">{COPY.directionScope}</p>
    {!valid && <p className="text-[12px] text-secondary">{COPY.invalidDirection}</p>}
    {!availability.enabled && <p className="text-[12px] text-secondary">{ASK_REFUSAL_COPY[availability.reason]}</p>}
    {feedback}
    <div className="flex flex-wrap gap-2"><button type="submit" className={ASK_PRIMARY_CLASS} disabled={!enabled}><SteadyLabel busy={pending} rest={COPY.save} working={COPY.pending} /></button>
      <button type="button" className={ASK_CONTROL_CLASS} disabled={pending} onClick={() => { if (!pending) onCancel(); }}>{COPY.cancel}</button></div>
  </form>;
}
