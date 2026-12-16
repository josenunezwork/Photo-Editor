/** The paid removal text today's code writes for a saved call, from its saved plan and goal. Words only; nothing is sent. */
import { removalTargetNoun } from '@/automationRuntime/generalImage/layerProgramFlow';
import { plannerGoalPersonWords } from '@/automationRuntime/generalImage/plannerGenerativeAdmission';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { paidPatchPrompt, PAID_PATCH_PROMPT_LIMIT, type PaidFrameEdge } from '@/lib/automation/generalImage/paidPatchPrompt';
import { paidRemovalBrief } from '@/lib/automation/generalImage/paidRemovalBrief';
import { removalTargetFromWords } from '@/lib/automation/generalImage/removalTargetWords';
import { geminiMaskFreeBrief } from '../../generalImageWorker/geminiEditInput';

export interface SavedRemovalCall {
  readonly id: string;
  readonly goal: string;
  readonly sent: string;
  readonly width: number;
  readonly height: number;
  /** The call travelled without a mask picture, so the worker rewrote the text to name a place in the crop. */
  readonly maskFree: boolean;
  readonly box: Readonly<{ x: number; y: number; width: number; height: number }> | null;
  readonly program: LayerProgram & { readonly layers?: LayerProgram['pre'] };
}

const RETIRED_NOTE_RE = /with no trace of/iu;
const FIXED_BRIEF_RE = /^the surface continuing unbroken where the (.+?) was(?:, and (.+) left intact)?$/iu;

/** The brief today's flow writes for the saved layer; a planner's own request and the witness brief travel as saved. */
export function currentBrief(call: SavedRemovalCall): string {
  const layer = [...(call.program.layers ?? []), ...(call.program.pre ?? []), ...(call.program.post ?? [])]
    .find(item => item.kind === 'patch' && 'generative' in item.source);
  if (!layer || layer.kind !== 'patch' || !('generative' in layer.source)) throw new Error(`${call.id}: the saved plan has no paid layer.`);
  const saved = layer.source.generative.prompt;
  const fixed = FIXED_BRIEF_RE.exec(saved);
  if (!fixed && !RETIRED_NOTE_RE.test(saved)) return saved;
  const noun = removalTargetNoun(call.program, layer) ?? removalTargetFromWords(plannerGoalPersonWords(call.goal));
  const keep = (fixed?.[2] ?? '').split(/,\s+|\s+and\s+/u).map(name => name.replace(/^the /u, '').replace(/ background plane$/u, '')).filter(Boolean);
  return paidRemovalBrief({ target: noun ?? 'marked object', keep });
}

export function currentRequest(call: SavedRemovalCall): { text: string; delivered: string } {
  const frameEdges = (/cut off by the (.+?) edges? as it is/u.exec(call.sent)?.[1] ?? '').split(/, | and /u).filter(Boolean) as PaidFrameEdge[];
  const text = paidPatchPrompt(currentBrief(call), { kind: 'remove', width: call.width, height: call.height, frameEdges });
  const again = paidPatchPrompt(text, { kind: 'remove', width: call.width, height: call.height, frameEdges });
  if (again !== text) throw new Error(`${call.id}: the worker would re-word the request.\n${text}\n${again}`);
  if (text.length > PAID_PATCH_PROMPT_LIMIT) throw new Error(`${call.id}: ${text.length} characters.`);
  const delivered = call.maskFree && call.box ? geminiMaskFreeBrief(text, call.box, call.width, call.height) : text;
  if (delivered === null) throw new Error(`${call.id}: a mask-free call would now send its mask picture.`);
  return { text, delivered };
}
