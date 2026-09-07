import { useId } from 'react';
import type { CreativeAssignmentInvolvementV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { ASK_CONTROL_CLASS, ASK_COPY, ASK_MODE_COPY, ASK_REFUSAL_COPY } from './askCopy';

export interface AskInvolvementControlProps {
  readonly involvement: CreativeAssignmentViewV1['involvement'];
  readonly availability: CreativeAssignmentViewV1['actions']['set-involvement'];
  readonly onChange: (mode: CreativeAssignmentInvolvementV1) => void;
}

export function AskInvolvementControl({ involvement, availability, onChange }: AskInvolvementControlProps) {
  const id = useId();
  const options = [...new Set(involvement.qualified)];
  if (options.length === 0) return null;
  return <div className="grid min-w-0 gap-1">
    {options.length > 1 ? <>
      <label htmlFor={id} className="sr-only">{ASK_COPY.involvement}</label>
      <select id={id} className={`${ASK_CONTROL_CLASS} w-full`} value={involvement.selected}
        disabled={!availability.enabled} aria-describedby={`${id}-meaning`}
        onChange={(event) => {
          const selected = options.find(mode => mode === event.currentTarget.value);
          if (selected && availability.enabled) onChange(selected);
        }}>
        {!options.includes(involvement.selected) ? <option value={involvement.selected} disabled>{ASK_MODE_COPY[involvement.selected].label}</option> : null}
        {options.map(mode => <option value={mode} key={mode}>{ASK_MODE_COPY[mode].label}</option>)}
      </select>
    </> : <p className="text-[12px] text-secondary">{ASK_MODE_COPY[involvement.effective].label}</p>}
    <p id={`${id}-meaning`} className="text-[11px] leading-4 text-secondary">
      {involvement.pending ? ASK_COPY.pendingMode : ASK_MODE_COPY[involvement.effective].description}
      {involvement.selected === 'finish-draft' ? ` ${ASK_COPY.finishMeaning}` : ''}
    </p>
    {!availability.enabled && options.length > 1 ? <p className="text-[11px] leading-4 text-secondary">{ASK_REFUSAL_COPY[availability.reason]}</p> : null}
  </div>;
}
