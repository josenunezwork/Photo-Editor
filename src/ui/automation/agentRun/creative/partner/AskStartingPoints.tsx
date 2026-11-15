import { Fragment, type ReactNode } from 'react';
import type { Document } from '@/model/Document';
import { regionGridIsAdmittedV1 } from '@/lib/automation/agent/creativePartner/regions/regionMaskAlgebra';
import { CREATIVE_ASSIGNMENT_STEPS_V1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1, creativeAssignmentLookV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { ASK_SHORT_CHROME } from './AskWorkspaceFrame';
import { ASK_COPY, ASK_MORE_MOODS, ASK_STARTERS, ASK_SUBJECT_STARTERS, type AskStarter } from './askCopy';

export type AskStarterTileRoom = 'featured' | 'compact';

/** A measured correction is offered only when every operation is admitted for an area. */
export function askStarterAvailableInArea(starter: AskStarter, measured: CreativeAssignmentGraphV1 | null = null): boolean {
  const kinds = starter.id === 'enhance' ? measured?.operations.map(operation => operation.kind) : starter.property ? CREATIVE_ASSIGNMENT_STEPS_V1[starter.property].steps.map(([kind]) => kind)
    : starter.look ? creativeAssignmentLookV1(starter.look)?.operations?.map(operation => operation.kind) : null;
  const admitted: readonly CreativeAssignmentOperationValueV1['kind'][] = CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1;
  return !!kinds?.length && kinds.every(kind => admitted.includes(kind));
}

/** Metadata only: finding a subject waits for an explicit request. */
export function askSubjectStartersEligible(document: Document | null): boolean {
  return !!document && document.layers.length === 1 && document.layers[0]?.type === 'raster'
    && regionGridIsAdmittedV1(document.width, document.height);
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
}: Readonly<{
  introduced?: boolean;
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
  const available = (starter: AskStarter) => !area || askStarterAvailableInArea(starter, measuredEnhance);
  const extraMoods = ASK_MORE_MOODS.filter(available);
  const tilesActive = hasPhoto && renderTileStarter !== undefined;
  const engineGroup = !area && engineStarters.length > 0 ? <div role="group" aria-label={ASK_COPY.withEngine}
      className="grid gap-1">
      <p className="text-[11px] leading-4 text-secondary">{ASK_COPY.withEngine}</p>
      {engineEstimate}
      <div className={tilesActive ? 'grid grid-cols-4 gap-1' : 'flex flex-wrap gap-1'}>{engineStarters.map(starter => tilesActive ? renderTileStarter(starter, 'compact') : renderStarter(starter))}</div>
    </div> : null;
  return <div role="group" aria-label={ASK_COPY.starters} data-ask-starters="true" className={`grid gap-2 ${ASK_SHORT_CHROME.starterGap}`}>
    {introduced ? <p data-ask-intro="true" className="text-[12px] leading-4 text-secondary">{area ? ASK_COPY.areaStarters : ASK_COPY.firstScreen}</p> : null}
    {(['fixes', 'moods', 'finishing'] as const).map(group => {
      const starters = ASK_STARTERS.filter(starter => starter.group === group && available(starter));
      if (starters.length === 0) return null;
      const room: AskStarterTileRoom = group === 'moods' ? 'featured' : 'compact';
      return <Fragment key={group}><div role="group" aria-label={ASK_COPY[group]} className="grid gap-1">
        <p className="text-[11px] leading-4 text-secondary">{ASK_COPY[group]}</p>
        {tilesActive ? (
          <div className={`grid grid-cols-4 gap-1 content-start ${room === 'featured' ? 'min-h-[88px] [@media(max-height:820px)]:min-h-14' : 'min-h-[68px] [@media(max-height:820px)]:min-h-11'}`} data-ask-starter-tiles={group}>
            {starters.map(starter => renderTileStarter(starter, room))}
          </div>
        ) : (
          <div className="flex flex-wrap gap-1">{starters.map(renderStarter)}</div>
        )}
        {/* The rest of the moods open where the moods are, not below an unrelated row. */}
        {group === 'moods' && extraMoods.length > 0 ? <details className="text-[12px] text-secondary"
          onToggle={event => onMoreMoodsOpenChange?.(event.currentTarget.open)}>
          <summary className={`focus-ring w-fit cursor-pointer rounded py-1 hover:text-primary ${ASK_SHORT_CHROME.starterSummary}`}>{ASK_COPY.moreMoods}</summary>
          {tilesActive ? (
            <div className="mt-1.5 grid grid-cols-4 gap-1" data-ask-starter-tiles="more-moods">
              {extraMoods.map(starter => renderTileStarter(starter, 'featured'))}
            </div>
          ) : (
            <div className="mt-1 flex flex-wrap gap-1">{extraMoods.map(renderStarter)}</div>
          )}
        </details> : null}
      </div>{group === 'fixes' ? engineGroup : null}</Fragment>;
    })}
    {!area && subjectBackground ? <div role="group" aria-label={ASK_COPY.subjectBackground} className="grid gap-1">
      <p className="text-[11px] leading-4 text-secondary">{ASK_COPY.subjectBackground}</p>
      <div className="flex flex-wrap gap-1">{ASK_SUBJECT_STARTERS.map(renderStarter)}</div>
    </div> : null}

  </div>;
}
