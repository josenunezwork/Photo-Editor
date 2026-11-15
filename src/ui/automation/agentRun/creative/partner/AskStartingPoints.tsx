import type { ReactNode } from 'react';
import type { Document } from '@/model/Document';
import { regionGridIsAdmittedV1 } from '@/lib/automation/agent/creativePartner/regions/regionMaskAlgebra';
import { CREATIVE_ASSIGNMENT_STEPS_V1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1, creativeAssignmentLookV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { ASK_SHORT_CHROME } from './AskWorkspaceFrame';
import { ASK_COPY, ASK_MORE_MOODS, ASK_STARTERS, ASK_SUBJECT_STARTERS, type AskStarter } from './askCopy';

export type AskStarterTileRoom = 'featured';

/** A measured correction is offered only when every operation is admitted for an area. */
export function askStarterAvailableInArea(starter: AskStarter, measured: CreativeAssignmentGraphV1 | null = null): boolean {
  const kinds = starter.id === 'enhance' ? measured?.operations.map(operation => operation.kind) : starter.property ? CREATIVE_ASSIGNMENT_STEPS_V1[starter.property].steps.map(([kind]) => kind)
    : starter.look ? creativeAssignmentLookV1(starter.look)?.operations?.map(operation => operation.kind) : null;
  const admitted: readonly CreativeAssignmentOperationValueV1['kind'][] = CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1;
  return !!kinds?.length && kinds.every(kind => admitted.includes(kind));
}

/** Metadata check for local subject/background starters; cutout inference runs in idle time after whole-photo tiles paint. */
export function askSubjectStartersEligible(document: Document | null): boolean {
  if (!document || !regionGridIsAdmittedV1(document.width, document.height, Number.MAX_SAFE_INTEGER)) return false;
  const [base, ...rest] = document.layers;
  if (!base || base.type !== 'raster' || base.text !== undefined || base.vector !== undefined || base.smartObject !== undefined) {
    return false;
  }
  if (rest.length === 0 && base.effects.length > 0 && base.locked) return false;
  return rest.every(layer => layer.type === 'adjustment');
}

export function AskStartingPoints({
  area,
  engineStarters,
  engineEstimate,
  renderStarter,
  renderTileStarter,
  hasPhoto = false,
  onMoreMoodsOpenChange,
  measuredEnhance = null,
  subjectBackground = false,
  introduced = true,
  ranked,
}: Readonly<{
  introduced?: boolean;
  ranked?: readonly string[];
  subjectBackground?: boolean;
  measuredEnhance?: CreativeAssignmentGraphV1 | null;
  hasPhoto?: boolean;
  onMoreMoodsOpenChange?: (open: boolean) => void;
  area: boolean;
  engineStarters: readonly AskStarter[];
  engineEstimate?: ReactNode;
  renderStarter: (starter: AskStarter) => ReactNode;
  renderTileStarter?: (starter: AskStarter, room: AskStarterTileRoom) => ReactNode;
}>) {
  const available = (starter: AskStarter) => starter.group === 'background'
    ? !area && subjectBackground
    : !area || askStarterAvailableInArea(starter, measuredEnhance);
  const allTileStarters = [...ASK_STARTERS, ...ASK_SUBJECT_STARTERS, ...ASK_MORE_MOODS];
  const ordered = ranked ? ranked.flatMap(text => {
    const starter = allTileStarters.find(item => item.text === text);
    return starter && available(starter) ? [starter] : [];
  }) : ASK_STARTERS.filter(available);
  const featured: AskStarter[] = [];
  if (ranked) {
    for (const starter of ordered) {
      if (featured.length >= 3) break;
      if (starter.group === 'background' && featured.some(item => item.group === 'background')) continue;
      featured.push(starter);
    }
  } else {
    for (const group of ['fixes', 'moods', 'finishing'] as const) {
      const match = ordered.find(starter => starter.group === group);
      if (match) featured.push(match);
    }
  }
  const extraMoods = ranked ? [...ordered.filter(starter => !featured.includes(starter)), ...ASK_MORE_MOODS.filter(starter => !ranked.includes(starter.text) && available(starter))]
    : [...ASK_STARTERS.filter(starter => !featured.includes(starter)), ...ASK_MORE_MOODS].filter(available);
  const tilesActive = hasPhoto && renderTileStarter !== undefined;
  const engineGroup = !area && engineStarters.length > 0 ? <div role="group" aria-label={ASK_COPY.withEngine}
      className="grid gap-1">
      <p className="text-[11px] leading-4 text-secondary">{ASK_COPY.withEngine}</p>
      {engineEstimate}
      <div className="flex flex-wrap gap-1">{engineStarters.map(renderStarter)}</div>
    </div> : null;
  return <div role="group" aria-label={ASK_COPY.starters} data-ask-starters="true" className={`grid gap-2 ${ASK_SHORT_CHROME.starterGap}`}>
    {introduced ? <p data-ask-intro="true" className="text-[12px] leading-4 text-secondary">{area ? ASK_COPY.areaStarters : ASK_COPY.firstScreen}</p> : null}
    {tilesActive ? <div className="grid min-h-[88px] grid-cols-3 content-start gap-1 [@media(max-height:820px)]:min-h-14" data-ask-starter-tiles="recommended">
      {featured.map(starter => renderTileStarter(starter, 'featured'))}
    </div> : (['fixes', 'moods', 'finishing'] as const).map(group => <div key={group} role="group" aria-label={ASK_COPY[group]} className="grid gap-1">
      <p className="text-[11px] leading-4 text-secondary">{ASK_COPY[group]}</p>
      <div className="flex flex-wrap gap-1">{ASK_STARTERS.filter(starter => starter.group === group && available(starter)).map(renderStarter)}</div>
    </div>)}
    {engineGroup}
    {!area && !tilesActive && subjectBackground ? <div role="group" aria-label={ASK_COPY.subjectBackground} className="grid gap-1">
      <p className="text-[11px] leading-4 text-secondary">{ASK_COPY.subjectBackground}</p>
      <div className="flex flex-wrap gap-1">{ASK_SUBJECT_STARTERS.map(renderStarter)}</div>
    </div> : null}
    {extraMoods.length > 0 ? <details className="text-[12px] text-secondary"
      onToggle={event => onMoreMoodsOpenChange?.(event.currentTarget.open)}>
      <summary className={`focus-ring w-fit cursor-pointer rounded py-1 hover:text-primary ${ASK_SHORT_CHROME.starterSummary}`}>{ASK_COPY.moreMoods}</summary>
      {tilesActive ? <div className="mt-1.5 grid grid-cols-3 gap-1" data-ask-starter-tiles="more-moods">
        {extraMoods.map(starter => renderTileStarter(starter, 'featured'))}
      </div> : <div className="mt-1 flex flex-wrap gap-1">{ASK_MORE_MOODS.filter(available).map(renderStarter)}</div>}
    </details> : null}
  </div>;
}
