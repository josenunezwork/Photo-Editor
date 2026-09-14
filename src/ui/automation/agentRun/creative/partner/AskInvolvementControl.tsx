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
        disabled={!availability.enabled}
        /* F6-4 — a disabled select names its refusal as well as its meaning. The
           refusal line used to carry no id and be referenced by nothing, so at or
           below `ASK_SHORT_CHROME_MAX_HEIGHT` — which deliberately includes the
           812 px phone sheet — the header's compaction took every <p> in this
           subtree `sr-only` and left a greyed control with no visible reason AND no
           aria relationship carrying one. Both conditions always coincide: the
           refusal renders only when `options.length > 1`, which is the same test
           that makes this a select at all. */
        aria-describedby={availability.enabled ? `${id}-meaning` : `${id}-meaning ${id}-refusal`}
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
    {!availability.enabled && options.length > 1 ? <p id={`${id}-refusal`} className="text-[11px] leading-4 text-secondary">{ASK_REFUSAL_COPY[availability.reason]}</p> : null}
  </div>;
}
