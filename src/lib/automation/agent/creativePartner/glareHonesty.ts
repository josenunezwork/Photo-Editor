import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { CREATIVE_ASSIGNMENT_GLARE_PHRASES_V1, creativeAssignmentFieldChangesV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { repairAskSpellingV1 } from '@/lib/automation/agent/creativePartner/spellingRepair';

/**
 * "Fix the glare here" drafts on the device as recovered highlights (see `CREATIVE_ASSIGNMENT_GLARE_PHRASES_V1`): the
 * highlights come down and the reflection stays. A draft for glare wording therefore says so in plain words and offers
 * the engine, whose `repair-glare` operation removes the reflection itself. Highlight wording ("recover the
 * highlights", "the sky is blown out") gets nothing from here: its draft is the whole answer.
 */
export const GLARE_HONESTY_COPY_V1 = Object.freeze({
  note: 'I recovered the highlights; the glare itself is still there.',
  useEngine: 'Use the engine',
});

/** The engine operation that removes reflected light (`operationRegistry.ts`, offered on glare wording). */
export const GLARE_ENGINE_OPERATION_V1 = 'repair-glare';

export type GlareEngineHandoffV1 = Readonly<{
  op: typeof GLARE_ENGINE_OPERATION_V1;
  /** The person's own words; they name glare, which is what makes the engine offer `repair-glare`. */
  words: string;
  /** `marked-area`: the engine edits only the area the person marked ("here"); the caller passes its live mask. */
  area: 'marked-area' | 'whole-photo';
}>;

export type GlareHonestyV1 = Readonly<{
  /** Said after the draft's own reply line. */
  note: string;
  action: Readonly<{ label: string; handoff: GlareEngineHandoffV1 }>;
}>;

function normalized(text: string): string {
  const repaired = repairAskSpellingV1(text).text.toLowerCase().replace(/[’‘]/gu, "'");
  return ` ${repaired.replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/gu, ' ').trim()} `;
}

/** True when the request uses one of the glare wordings Ask drafts as recovered highlights. */
export function namesDeviceGlareV1(text: string): boolean {
  if (typeof text !== 'string' || !text.trim()) return false;
  const words = normalized(text);
  return CREATIVE_ASSIGNMENT_GLARE_PHRASES_V1.some(phrase => words.includes(` ${phrase} `));
}

/**
 * The honest note and the engine offer for a device draft, or null. Both must hold: the request named glare, and this
 * draft pulled the highlights down (so a refused or unrelated draft never claims highlights were recovered).
 */
export function glareHonestyV1(input: Readonly<{
  text: string;
  before: CreativeAssignmentGraphV1;
  after: CreativeAssignmentGraphV1;
  /** An area is marked on the photo for this request. */
  areaMarked?: boolean;
}>): GlareHonestyV1 | null {
  if (!namesDeviceGlareV1(input.text)) return null;
  const changes = creativeAssignmentFieldChangesV1(input.before, input.after);
  const recovered = changes.filter(change => change.kind === 'shadows-highlights' && change.field === 'highlightsPermille'
    && change.to < change.from);
  if (recovered.length === 0) return null;
  const regional = recovered.every(change => change.scope.kind === 'region');
  const handoff: GlareEngineHandoffV1 = Object.freeze({
    op: GLARE_ENGINE_OPERATION_V1,
    words: input.text.trim(),
    area: input.areaMarked === true || regional ? 'marked-area' : 'whole-photo',
  });
  return Object.freeze({ note: GLARE_HONESTY_COPY_V1.note, action: Object.freeze({ label: GLARE_HONESTY_COPY_V1.useEngine, handoff }) });
}
