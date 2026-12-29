import { readKeptColorV1 } from './colorTreatments';
import { needsBrush } from '@/lib/command/steps/plainWish';
import type { CreativeAssignmentSourceV1 } from './assignmentTypes';
import { isStraightenRequestV1, readCropIntentV1 } from './geometryAndNoise';
import { canDraftCreativeAssignmentInRegionV1, splitLocalCreativeAssignmentSubmissionV1 } from './intentCompiler';
import { readMarkRemovalRequest } from './markRemovalRequest';
import { LEAVES_AS_IT_IS, sentencesOfMessage } from './messageSentences';
import { lookOfAllV1, readBareExcludedPartV1, readPartRemarkV1, readLookExclusionBesideLookV1, splitLookExclusionV1, splitLookPlacementV1, type LookExclusionTargetV1, type LookExclusionV1 } from './regions/lookExclusion';
import { readSubjectBackgroundRequest } from './regions/subjectBackgroundRequest';

/** "Natural", "everything else": how the result should be, and no part of the photo. */
const MANNER = /^(?:keep|leave|do not|don['’]?t|preserve|without|while)\b.*\b(?:(?:everything|the rest)\b.*|(?:the|its?) (?:overall )?(?:look|style|feel|vibe|mood)|natural(?:[- ]looking)?|realistic|simple|real|fake|overdone|too \p{L}+)(?: (?:the same|as (?:it )?is|alone|unchanged|though|tho))?[.!]?$/iu;
const NAMES_THE_BACKGROUND = /\b(?:background|backdrop|bg|wall|floor|ground|behind)\b/iu;

export interface CreativeAssignmentCompoundStepsV1 {
  readonly steps: readonly string[];
  /** Words that protect a part Ask cannot mask: nothing is drafted until the person says how. */
  readonly unboundProtection: string | null;
  /** A part every look in the message leaves out, or the one part they are all for. Absent when the message names none. */
  readonly exclusion?: Readonly<{ wording: string; target: LookExclusionTargetV1 }>;
}

/** A crop or turn moves the whole frame, so no part can be left out of it. */
const isLook = (step: string): boolean => readCropIntentV1(step) === null && !isStraightenRequestV1(step)
  && canDraftCreativeAssignmentInRegionV1(step);

export interface CreativeAssignmentPlacedStepV1 {
  readonly text: string;
  /** The look without its place, and the place. Null for a step that goes where it always goes. */
  readonly placed: Readonly<{ look: string; wording: string; target: LookExclusionTargetV1 }> | null;
}

/**
 * Several steps of which at least one names its own place: “brighter on the right and a bit warmer overall”. A step
 * that says “it” after a remark about a part (“the mug looks grey, can you liven it up”) is for that part too. Null
 * when no step has a place, so the message keeps its ordinary reading.
 */
export function readPlacedStepsV1(steps: readonly string[], size?: Pick<CreativeAssignmentSourceV1, 'width' | 'height'>): readonly CreativeAssignmentPlacedStepV1[] | null {
  if (steps.length < 2) return null;
  let remarked: LookExclusionTargetV1 | null = null;
  const read = steps.map((text): CreativeAssignmentPlacedStepV1 => {
    const own = readSubjectBackgroundRequest(text, 'local', size) || readKeptColorV1(text) ? null : splitLookPlacementV1(text);
    if (own?.exclusion.target && isLook(own.look)) {
      if (readPartRemarkV1(text)) remarked = own.exclusion.target;
      return { text, placed: { look: own.look, wording: text, target: own.exclusion.target } };
    }
    return remarked && /\bit\b/iu.test(text) && isLook(text)
      ? { text, placed: { look: text, wording: text, target: remarked } } : { text, placed: null };
  });
  return read.some(step => step.placed) ? read : null;
}

/** "Try and make it as authentic as possible" says how, and what is wished stands before it. */
const SAYS_ONLY_HOW = /\bmake (?:it|this|them) (?:look )?as (?:authentic|real(?:istic)?|natural|close|accurate|good|nice) as (?:possible|you can)\b/iu;
/** The one wish in a story of several sentences, so that whoever reads the message as a whole finds it. */
export function onlyWishOfStoryV1(text: string): string | null {
  if (sentencesOfMessage(text).length < 2) return null;
  const { steps, unboundProtection, exclusion } = readCreativeAssignmentCompoundStepsV1(text);
  return steps.length === 1 && !unboundProtection && !exclusion && !SAYS_ONLY_HOW.test(steps[0]!) ? steps[0]! : null;
}

/** What a story of several sentences asks for first. A question about it names this, not the whole story. */
export function firstWishOfStoryV1(text: string): string | null {
  return sentencesOfMessage(text).length < 2 ? null : readCreativeAssignmentCompoundStepsV1(text).steps.find(step => !LEAVES_AS_IT_IS.test(step)) ?? null;
}

/** Keep qualifications bound to the edit they constrain; apply no edit whose protection cannot be expressed. */
export function readCreativeAssignmentCompoundStepsV1(
  text: string,
  size?: Pick<CreativeAssignmentSourceV1, 'width' | 'height'>,
): CreativeAssignmentCompoundStepsV1 {
  // “Warmer at: the napkin on the right” is one thing to mark; its “right” is no side of the photo.
  if (text.includes(' at: ') && needsBrush(text)) return { steps: [text], unboundProtection: null };
  const parts = splitLocalCreativeAssignmentSubmissionV1(text, true), several = sentencesOfMessage(text).length > 1;
  const steps: string[] = [];
  const excluded: LookExclusionV1[] = [];
  let unboundProtection = null as string | null;
  /** What must stay, in words no mask fits. */
  const limits: string[] = [];
  // “Darken everything but the background” and “… not the background and the label” name a part with no verb.
  let partMayFollow = false;
  for (const part of parts) {
    const bare = partMayFollow ? readBareExcludedPartV1(part) : null;
    if (bare) {
      if (excluded.length === 0) steps[steps.length - 1] = lookOfAllV1(steps.at(-1)!);
      excluded.push(bare);
      continue;
    }
    partMayFollow = false;
    if (steps.length === 0 || !LEAVES_AS_IT_IS.test(part)) {
      const inside = readSubjectBackgroundRequest(part, 'local', size) || readKeptColorV1(part) ? null : splitLookExclusionV1(part);
      if (inside && isLook(inside.look)) {
        steps.push(inside.look);
        excluded.push(inside.exclusion);
        partMayFollow = true;
        continue;
      }
      const exclusion = steps.length > 0 ? readLookExclusionBesideLookV1(part) : null;
      // An unknown part belongs to the step it follows: “remove the logo but not the text” is not about a look.
      if (exclusion && (exclusion.target ? steps.some(isLook) : isLook(steps.at(-1)!))) {
        excluded.push(exclusion);
        partMayFollow = true;
        continue;
      }
      steps.push(part);
      partMayFollow = /\b(?:everything|everywhere)$/iu.test(part) && isLook(lookOfAllV1(part));
      continue;
    }
    const previous = steps.at(-1)!;
    // Recolor owns a color exclusion. A separate background-only step cannot recolor the hardware.
    const recolorIndex = steps.findIndex((step, index) => {
      if (!readSubjectBackgroundRequest(step, 'local', size)?.some(target => target.recolor)) return false;
      return steps.every((other, otherIndex) => index === otherIndex
        || readSubjectBackgroundRequest(other, 'local', size)?.every(target => target.target === 'background'));
    });
    const owner = recolorIndex >= 0 ? recolorIndex : steps.length - 1;
    const combined = `${steps[owner]} but ${part}`;
    const safeBackground = owner === 0 && steps.length === 1
      && /^\s*(?:darken|dim) (?:the )?background\b/iu.test(previous);
    if ((recolorIndex >= 0 || safeBackground) && readSubjectBackgroundRequest(combined, 'local', size)) {
      steps[owner] = combined;
      continue;
    }
    const exclusion = readLookExclusionBesideLookV1(part);
    if (exclusion?.target && steps.some(isLook)) {
      excluded.push(exclusion);
      partMayFollow = true;
    } else limits.push(part);
  }
  let held = null as string | null;
  for (const limit of limits) {
    if (MANNER.test(limit)) continue;
    const reads = steps.map(step => readSubjectBackgroundRequest(step, 'local', size)), touches = reads.some(read => read?.some(target => target.target !== 'background'));
    const onlyBehind = reads.every((read, at) => read !== null || !isLook(steps[at]!)) && reads.some(read => read !== null) && !touches;
    // White behind the shoe leaves the shoe as it is.
    if (onlyBehind && !NAMES_THE_BACKGROUND.test(limit)) {
      // The shadow lies on what is replaced, and goes with it: that is said beside the draft.
      if (/\b(?:shadows?|reflections?)\b/iu.test(limit)) steps.push(limit);
      // The words as a whole are no background to its reader; the steps are, for the background alone.
      else held ??= limit;
      continue;
    }
    // A look is drafted, and the limit it could not hold is named beside it. A removal or a new color waits for the person.
    if (steps.every(isLook) || several && !steps.some(step => readMarkRemovalRequest(step)?.supported)) steps.push(limit);
    else unboundProtection ??= limit;
  }
  // A warmer background leaves the face as it is, so the face needs no mask of its own.
  const isBehind = (step: string): boolean => readSubjectBackgroundRequest(step, 'local', size)?.every(read => read.target === 'background') ?? splitLookPlacementV1(step)?.exclusion.target === 'background';
  if (several && steps.some(isBehind) && steps.every(step => isBehind(step) || !isLook(step)) && excluded.every(item => item.target === 'non-face' || item.target === 'background')) excluded.length = 0;
  // “More contrast only on the product”: one look and the place it is for. Several looks may each have a place of their
  // own, which one mask cannot serve, so those keep their reading.
  // “Warmer, only on the product” arrives as two steps and is the same request.
  const placeable = steps.length === 1 ? steps[0]! : steps.length === 2 && /^(?:but )?(?:only|just)\b/iu.test(steps[1]!) ? steps.join(' ') : null;
  if (placeable !== null && excluded.length === 0 && unboundProtection === null && !readSubjectBackgroundRequest(placeable, 'local', size) && !readKeptColorV1(placeable)) {
    const placed = splitLookPlacementV1(placeable);
    if (placed?.exclusion.target && isLook(placed.look)) {
      return { steps: [placed.look], unboundProtection: null, exclusion: { wording: placed.exclusion.wording, target: placed.exclusion.target } };
    }
  }
  if (held && excluded.length === 0 && !several) excluded.push({ wording: held, target: 'background' });
  const first = excluded[0];
  // One mask serves one part. A part with no mask, or two different parts, waits for the person.
  const unserved = excluded.find(item => item.target === null) ?? excluded.find(item => item.target !== first!.target);
  if (several && unserved) { steps.push(unserved.wording); return { steps, unboundProtection }; }
  unboundProtection ??= unserved?.wording ?? null;
  return { steps, unboundProtection,
    ...(first?.target && unboundProtection === null ? { exclusion: { wording: first.wording, target: first.target } } : {}) };
}
