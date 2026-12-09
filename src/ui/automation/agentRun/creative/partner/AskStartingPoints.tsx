import { ChevronDown } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import type { Document } from '@/model/Document';
import { regionGridIsAdmittedV1 } from '@/lib/automation/agent/creativePartner/regions/regionMaskAlgebra';
import { CREATIVE_ASSIGNMENT_STEPS_V1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1, creativeAssignmentLookV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { SUBJECT_BACKGROUND_REFUSAL_COPY } from '@/ui/canvas/agent/partner/creativePartnerSubjectBackgroundCopy';
import type { AskStarterSubjectStatus } from './askPresentationTypes';
import { ASK_COPY, ASK_MORE_MOODS, ASK_STARTERS, ASK_SUBJECT_STARTERS, type AskStarter } from './askCopy';
import { ASK_STARTING_POINTS_COPY } from './askStartingPointsCopy';

export type AskStarterTileRoom = 'featured';
export type AskBackgroundStarterRenderOptions = Readonly<{
  ariaDisabled: boolean;
  describedBy?: string;
  onExplainChange: (show: boolean) => void;
}>;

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

/**
 * The starting points in the order the photo ranks them (or one of each kind, then catalogue order), and the further
 * moods that wait behind "More starting points". A look that cannot preview on this photo is left out.
 */
export function askRankedStarters({ area, measuredEnhance = null, ranked, looks }: Readonly<{ area: boolean;
  measuredEnhance?: CreativeAssignmentGraphV1 | null; ranked?: readonly string[]; looks?: Readonly<Record<string, string | null>> }>):
  { leadingTiles: AskStarter[]; moreMoods: AskStarter[] } {
  const usable = (starter: AskStarter) => (!area || askStarterAvailableInArea(starter, measuredEnhance)) && looks?.[starter.text] !== null;
  if (ranked) {
    const allTileStarters = [...ASK_STARTERS, ...ASK_MORE_MOODS];
    return {
      leadingTiles: ranked.flatMap(text => {
        const starter = allTileStarters.find(item => item.text === text);
        return starter && usable(starter) ? [starter] : [];
      }),
      moreMoods: ASK_MORE_MOODS.filter(starter => !ranked.includes(starter.text) && usable(starter)),
    };
  }
  const ordered = ASK_STARTERS.filter(usable);
  const leading = (['fixes', 'moods', 'finishing'] as const).flatMap(group => {
    const match = ordered.find(starter => starter.group === group);
    return match ? [match] : [];
  });
  return { leadingTiles: [...leading, ...ordered.filter(starter => !leading.includes(starter))], moreMoods: ASK_MORE_MOODS.filter(usable) };
}

/** ASKTOUR2: after "Ask can't make this change", the photo's best few starting points, as chips under that line. */
export const ASK_REFUSAL_STARTER_COUNT = 3;

/** Photo tiles shown before "More starting points": two rows of three at every desktop size. */
export const ASK_STARTER_TILES_VISIBLE = 6;

/** A starter photo tile: a square as wide as its column, filled edge to edge by the look, a same-size skeleton until it is ready. */
export const ASK_STARTER_TILE_CLASS = 'focus-ring group grid w-full min-w-0 content-start gap-1 rounded p-0 text-left';
export function AskStarterTileFace({ label, lookUrl }: Readonly<{ label: string; lookUrl: string | null }>) {
  return <>
    <span aria-hidden="true" data-ask-starter-thumb={lookUrl ? 'ready' : 'empty'}
      className={`relative block aspect-square w-full overflow-hidden rounded ${lookUrl ? 'bg-canvas' : 'bg-panel-raised animate-pulse motion-reduce:animate-none'}`}>
      {lookUrl ? <img src={lookUrl} alt="" decoding="async"
        className="size-full object-cover transition-[filter] duration-150 ease-pro group-hover:brightness-110 group-focus-visible:brightness-110" /> : null}
    </span>
    <span className="block h-4 truncate text-[11px] leading-4 text-secondary transition-colors duration-150 group-hover:text-primary group-focus-visible:text-primary">{label}</span>
  </>;
}
/** Subject-and-background and text starters: one wrapping row of 28 px chips (44 px under a coarse pointer). */
export const ASK_STARTER_CHIP_CLASS = 'focus-ring inline-flex h-7 items-center rounded-full border border-border px-3 text-[12px] font-medium leading-4 text-primary transition-colors duration-150 hover:bg-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent [@media(pointer:coarse)]:min-h-11';

export function AskStartingPoints({
  area,
  engineStarters,
  engineNote = null,
  engineEstimate,
  renderStarter,
  renderTileStarter = renderStarter,
  renderBackgroundStarter,
  onMoreMoodsOpenChange,
  measuredEnhance = null,
  subjectBackground = false,
  subjectStatus = 'pending',
  introduced = true,
  ranked,
  looks,
}: Readonly<{
  introduced?: boolean;
  ranked?: readonly string[];
  /** Rendered looks by starter text: a URL when ready, `null` when the look cannot preview on this photo. */
  looks?: Readonly<Record<string, string | null>>;
  subjectBackground?: boolean;
  subjectStatus?: AskStarterSubjectStatus;
  measuredEnhance?: CreativeAssignmentGraphV1 | null;
  onMoreMoodsOpenChange?: (open: boolean) => void;
  area: boolean;
  engineStarters: readonly AskStarter[];
  /** One plain line under the engine's starting points saying why some are not offered. */
  engineNote?: string | null;
  engineEstimate?: ReactNode;
  renderStarter: (starter: AskStarter) => ReactNode;
  renderTileStarter?: (starter: AskStarter, room: AskStarterTileRoom) => ReactNode;
  renderBackgroundStarter?: (starter: AskStarter, options: AskBackgroundStarterRenderOptions) => ReactNode;
}>) {
  const [explainNoSubject, setExplainNoSubject] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const noSubjectReasonId = useId();
  const gridId = useId();
  const noSubject = subjectStatus === 'no-subject';
  const available = (starter: AskStarter) => !area || askStarterAvailableInArea(starter, measuredEnhance);
  const wholePhoto = ASK_STARTERS.filter(available);
  // Nothing on the canvas for a look to change: every whole-photo look came back unavailable.
  const blank = looks !== undefined && wholePhoto.length > 0 && wholePhoto.every(starter => looks[starter.text] === null);
  const { leadingTiles, moreMoods } = askRankedStarters({ area, measuredEnhance, ranked, looks });
  const shown = leadingTiles.slice(0, ASK_STARTER_TILES_VISIBLE);
  const extra = [...leadingTiles.slice(ASK_STARTER_TILES_VISIBLE), ...moreMoods];
  const toggleMore = () => {
    const next = !expanded;
    setExpanded(next);
    onMoreMoodsOpenChange?.(next);
  };
  const intro = blank ? ASK_STARTING_POINTS_COPY.blankIntro : area ? ASK_STARTING_POINTS_COPY.areaIntro : ASK_STARTING_POINTS_COPY.intro;
  if (blank) {
    return <div role="group" aria-label={ASK_COPY.starters} data-ask-starters="true" data-ask-starters-blank="true" className="grid gap-1">
      {introduced ? <p data-ask-intro="true" className="text-[13px] leading-5 text-primary">{intro}</p> : null}
      <p className="text-[11px] leading-4 text-secondary">{ASK_STARTING_POINTS_COPY.blankLine}</p>
    </div>;
  }
  const backgroundGroup = !area && subjectBackground ? <div role="group" aria-label={ASK_COPY.subjectBackground}
    data-ask-starter-group="background" className="grid gap-1">
    <div className="flex flex-wrap gap-2" data-ask-starter-tiles="background">
      {ASK_SUBJECT_STARTERS.map(starter => renderBackgroundStarter
        ? renderBackgroundStarter(starter, {
            ariaDisabled: noSubject,
            describedBy: noSubject ? noSubjectReasonId : undefined,
            onExplainChange: setExplainNoSubject,
          })
        : <button type="button" key={starter.id} className={ASK_STARTER_CHIP_CLASS}
            aria-disabled={noSubject || undefined}
            aria-describedby={noSubject ? noSubjectReasonId : undefined}
            onPointerEnter={() => { if (noSubject) setExplainNoSubject(true); }}
            onPointerLeave={() => setExplainNoSubject(false)}
            onFocus={() => { if (noSubject) setExplainNoSubject(true); }}
            onBlur={() => setExplainNoSubject(false)}>{starter.label}</button>)}
    </div>
    {noSubject ? <p id={noSubjectReasonId} data-ask-subject-reason="true"
      className={explainNoSubject ? 'text-[11px] leading-4 text-secondary' : 'sr-only'}>
      {SUBJECT_BACKGROUND_REFUSAL_COPY['no-subject']}
    </p> : null}
  </div> : null;
  const engineGroup = !area && engineStarters.length > 0 ? <div role="group" aria-label={ASK_COPY.withEngine}
      className="grid gap-1">
      <p className="text-[11px] leading-4 text-secondary">{ASK_COPY.withEngine}</p>
      {engineEstimate}
      <div className="flex flex-wrap gap-2">{engineStarters.map(renderStarter)}</div>
      {engineNote ? <p data-ask-engine-note="true" className="text-[11px] leading-4 text-secondary">{engineNote}</p> : null}
    </div> : null;
  return <div role="group" aria-label={ASK_COPY.starters} data-ask-starters="true" className="grid gap-3">
    {introduced ? <p data-ask-intro="true" className="text-[13px] leading-5 text-primary">{intro}</p> : null}
    {/* Three equal columns across the panel: a tile's size comes from its column, never from its look. */}
    <div id={gridId} className="grid grid-cols-3 content-start gap-2" data-ask-starter-tiles="recommended">
      {shown.map(starter => renderTileStarter(starter, 'featured'))}
      {expanded && extra.length > 0 ? <div className="contents" data-ask-starter-tiles="more-moods">
        {extra.map(starter => renderTileStarter(starter, 'featured'))}
      </div> : null}
    </div>
    {backgroundGroup}
    {engineGroup}
    {extra.length > 0 ? <button type="button" data-ask-starters-more="true" aria-expanded={expanded} aria-controls={gridId}
      className="focus-ring -ml-1 inline-flex h-7 w-fit items-center gap-1 rounded px-1 text-[12px] font-medium text-secondary transition-colors duration-150 hover:bg-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
      onClick={toggleMore}>
      <ChevronDown aria-hidden="true" size={14} className={`transition-transform duration-150 ease-pro motion-reduce:transition-none ${expanded ? 'rotate-180' : ''}`} />
      {expanded ? ASK_STARTING_POINTS_COPY.fewerStartingPoints : ASK_STARTING_POINTS_COPY.moreStartingPoints}
    </button> : null}
  </div>;
}
