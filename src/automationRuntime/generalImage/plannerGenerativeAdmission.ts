import { isRemovalRequest } from '@/lib/automation/generalImage/removalRequest';
import { readLocalFrameRequest, readLocalResizeRequest } from '@/lib/automation/generalImage/localFrameRequest';
import { readSceneStagingRequest } from '@/lib/automation/generalImage/sceneStagingRequest';
import { requestedRecolorTarget } from '@/lib/automation/generalImage/targetColorResolver';

/**
 * Paid-generation admission on a plan turn.
 *
 * Two routes open the generative Source to the planner. The person's own wording (the leading-verb reader in
 * generalImageProgramTask.ts, unchanged) admits it before the first plan. Otherwise the planner judges: on a plan turn
 * whose image service is configured but whose generative Source was withheld, its cannot-meet reply may carry
 * `needsNewPixels` (layerProgramContract.ts). The host then re-plans once with the Source offered when the cheap
 * conditions below hold. Neither route spends anything by itself: holds, the spend ceiling, consent and capacity are
 * checked for every call at dispatch.
 */

/**
 * The person's instruction asks for an edit with an on-device route (removal, recolour, frame, resize, tone, crop,
 * straighten, upscale, cut-out, replacing a badge or logo). Such a request never opens the generative Source on the first
 * plan, whoever asks for it. Moved unchanged from layerProgramFlow.ts.
 */
export function admitsInitialGenerativeSource(goal: string): boolean {
  const request = goal.trim().replace(/^(?:(?:can|could|would) you\s+)?(?:please\s+)?/iu, '');
  // An explicit request to use the image model carries authority beyond its availability.
  if (/^use\s+(?:the\s+)?(?:image (?:service|model)|generative (?:AI|fill))\b/iu.test(request)) return true;
  return !(isRemovalRequest(request) || requestedRecolorTarget(request) !== null
    || readLocalFrameRequest(request) !== null || readLocalResizeRequest(request) !== null
    || /^(?:paint out|hide|cover up|wipe|recolou?r|brighten|darken|adjust|tone|crop|frame|straighten|upscale|cut[ -]?out|studio[ -]cutout)\b/iu.test(request)
    || /^replace\b[^.!?]*\b(?:badge|label|logo|watermark|attached|provided)\b/iu.test(request));
}

/**
 * The person's own words in a plan goal. A post-Keep follow-up goal (generalImageFollowupGoal, or the follow-up re-plan
 * frame) carries the latest words on its `Follow-up:` line; any other goal is the person's instruction as given. A later
 * follow-up nests the earlier composed goal as its `Previous request:` (generalImageFollowupController.ts), so the
 * latest words are on the LAST `Follow-up:` line, not the first. This is a guess good enough to check what a plan covers;
 * whether a paid picture may be offered is decided by readNewestRequest (newestRequest.ts).
 */
export function plannerGoalPersonWords(goal: string): string {
  if (!goal.startsWith('Previous request: ')) return goal;
  const lines = [...goal.matchAll(/^Follow-up: ([^\n]*)$/gmu)];
  return lines.at(-1)?.[1] ?? goal;
}

export type PlannerGenerativeNeedDecision =
  | Readonly<{ admitted: true }>
  | Readonly<{ admitted: false; refusal: 'no-need' | 'already-asked' | 'starting-program' | 'service' | 'unreadable-request' | 'on-device-request' | 'scene-staging' }>;

/**
 * Whether the planner's `needsNewPixels` judgement opens the generative Source for one re-plan. `goal` is what
 * readNewestRequest allows, never planner text or a composed follow-up frame; null opens nothing.
 */
export function decidePlannerGenerativeNeed(input: Readonly<{
  goal: string | null;
  needsNewPixels: Readonly<{ reason: string }> | null | undefined;
  /** The flow's own image-service state now: service allowed, scene offers generation, capacity left. */
  serviceUsable: boolean;
  /** A needsNewPixels reply already re-planned this task. */
  alreadyAsked: boolean;
  /** The plan turn was a diff of a near-match starting program. */
  startingProgram: boolean;
}>): PlannerGenerativeNeedDecision {
  const refuse = (refusal: Extract<PlannerGenerativeNeedDecision, { admitted: false }>['refusal']) =>
    Object.freeze({ admitted: false as const, refusal });
  if (!input.needsNewPixels || input.needsNewPixels.reason.trim() === '') return refuse('no-need');
  if (input.alreadyAsked) return refuse('already-asked');
  if (input.startingProgram) return refuse('starting-program');
  if (!input.serviceUsable) return refuse('service');
  if (input.goal === null) return refuse('unreadable-request');
  if (!admitsInitialGenerativeSource(input.goal)) return refuse('on-device-request');
  // Scene staging is shelved (2026-12-02): one rule for both routes. planLocalGeometry refuses it at 0 s; a planner flag
  // must not reopen it as a paid whole-scene generation until it is un-shelved (ag-stagingone, 2026-12-11).
  if (readSceneStagingRequest(input.goal)) return refuse('scene-staging');
  return Object.freeze({ admitted: true as const });
}
