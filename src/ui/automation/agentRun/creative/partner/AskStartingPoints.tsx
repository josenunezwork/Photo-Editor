import type { Document } from '@/model/Document';
import { regionGridIsAdmittedV1 } from '@/lib/automation/agent/creativePartner/regions/regionMaskAlgebra';
import { CREATIVE_ASSIGNMENT_STEPS_V1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1, creativeAssignmentLookV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { ASK_MORE_MOODS, ASK_STARTERS, type AskStarter } from './askCopy';

// The starting-points grid is gone: the job list above the box (AskJobList) is Ask's one suggestion surface. What is left
// here are the starter helpers the refusal chips, the host and the thumbnail hook still read.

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

/**
 * The plain photo thumbnail travels on the looks record itself, as a hidden (non-enumerable) symbol property set by the
 * starter-thumbnail hook. Nothing in Ask reads it since the grid left; the hook still calls this, so it stays a no-op tag.
 */
const ASK_STARTER_PLAIN = Symbol('askStarterPlain');
export function withAskStarterPlainUrl<T extends Readonly<Record<string, string | null>>>(looks: T, plainUrl: string | null): T {
  if (plainUrl) Object.defineProperty(looks, ASK_STARTER_PLAIN, { value: plainUrl, enumerable: false });
  return looks;
}
