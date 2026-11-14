import type { ReactNode } from 'react';
import { CREATIVE_ASSIGNMENT_STEPS_V1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1, creativeAssignmentLookV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { ASK_COPY, ASK_MORE_MOODS, ASK_STARTERS, type AskStarter } from './askCopy';

/** A measured correction is offered only when every operation is admitted for an area. */
export function askStarterAvailableInArea(starter: AskStarter, measured: CreativeAssignmentGraphV1 | null = null): boolean {
  const kinds = starter.id === 'enhance' ? measured?.operations.map(operation => operation.kind) : starter.property ? CREATIVE_ASSIGNMENT_STEPS_V1[starter.property].steps.map(([kind]) => kind)
    : starter.look ? creativeAssignmentLookV1(starter.look)?.operations?.map(operation => operation.kind) : null;
  const admitted: readonly CreativeAssignmentOperationValueV1['kind'][] = CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1;
  return !!kinds?.length && kinds.every(kind => admitted.includes(kind));
}

export function AskStartingPoints({ area, engineStarters, renderStarter, measuredEnhance = null }: Readonly<{
  measuredEnhance?: CreativeAssignmentGraphV1 | null;
  area: boolean; engineStarters: readonly AskStarter[]; renderStarter: (starter: AskStarter) => ReactNode;
}>) {
  const available = (starter: AskStarter) => !area || askStarterAvailableInArea(starter, measuredEnhance);
  const extraMoods = ASK_MORE_MOODS.filter(available);
  return <div role="group" aria-label={ASK_COPY.starters} data-ask-starters="true" className="grid gap-2 border-t border-border px-3 pt-3">
    {area ? <p className="text-[12px] leading-4 text-secondary">{ASK_COPY.areaStarters}</p> : null}
    {(['fixes', 'moods', 'finishing'] as const).map(group => {
      const starters = ASK_STARTERS.filter(starter => starter.group === group && available(starter));
      if (starters.length === 0) return null;
      return <div key={group} role="group" aria-label={ASK_COPY[group]} className="grid gap-1">
        <p className="text-[11px] leading-4 text-secondary">{ASK_COPY[group]}</p>
        <div className="flex flex-wrap gap-1">{starters.map(renderStarter)}</div>
      </div>;
    })}
    {extraMoods.length > 0 ? <details className="text-[12px] text-secondary">
      <summary className="focus-ring w-fit cursor-pointer rounded py-1 hover:text-primary">{ASK_COPY.moreMoods}</summary>
      <div className="mt-1 flex flex-wrap gap-1">{extraMoods.map(renderStarter)}</div>
    </details> : null}
    {!area && engineStarters.length > 0 ? <div className="flex flex-wrap gap-1">{engineStarters.map(renderStarter)}</div> : null}
  </div>;
}
