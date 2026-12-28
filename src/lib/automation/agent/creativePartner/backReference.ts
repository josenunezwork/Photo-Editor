import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { sayFollowUpInFull } from '@/lib/command/steps/sayFollowUpInFull';
import { isOnDeviceFollowUpSentence, readTakeBackFollowUp } from '@/lib/command/steps/takeBackFollowUp';
import { sayNextPlainly } from '@/lib/command/steps/plainFollowUp';
import { isWrapped, sayPlainly } from '@/lib/command/steps/plainWish';
import { sayEachWishInFull } from '@/lib/command/steps/splitWishes';
import { sayWishesByPlaceV1 } from './clearWishes';
import { onlyWishOfStoryV1, readCreativeAssignmentCompoundStepsV1 } from './compoundSteps';
import { canDraftCreativeAssignmentInRegionV1, creativeAssignmentFollowUpV1 } from './intentCompiler';
import { sentencesOfMessage } from './messageSentences';
import { readDraftScopeFollowUpV1 } from './regions/draftScopeFollowUp';
import { isBackgroundBlurOnlyRequestV1 } from './regions/subjectBackgroundRequest';
import { repairAskSpellingV1 } from './spellingRepair';

const AGAIN_RE = /^(?:(?:do|apply) (?:it|that|this|the same(?: thing)?) )?(?:again|once more|one more time)$|^(?:the )?same again$/u;
const STRENGTH_MOD = '(?:(?:a (?:bit|little|touch|tad)|slightly|much|a lot|way|far) )?(?:less|more)';
const BLUR_ADJUST_RE = new RegExp(`^(?<amount>${STRENGTH_MOD}) blur(?:ry)?$`, 'u');
const BLUR_LESS_RE = /^(?:(?:it's|its|that's|thats|it is|that is) )?(?:(?:not (?:quite )?(?:so|that|as)|a (?:bit|little) )?blurry|too blurry)$/u;
const BLUR_SOFTER_RE = /^(?:(?:a (?:bit|little|touch|tad)|slightly|even) )?softer$/u;
const STRENGTH_ONLY_RE = new RegExp(`^${STRENGTH_MOD}$`, 'u');
const SIDE_WORD = 'left|right|top|bottom|upper|lower';
const SAME_SIDE_RE = new RegExp(
  `^(?:(?:(?:do|apply|put) )?(?:the )?same(?: thing)? (?:for|on|to) (?:the )?(?<same>${SIDE_WORD})(?: (?:side|half|part))?(?:,? (?:too|as well|also))?|(?:(?:for|on|to) )?(?:the )?(?<also>${SIDE_WORD}) (?:side|half|part),? (?:too|as well|also))$`,
  'u',
);
const TARGET_PHRASE = '[a-z]+(?: [a-z]+){0,2}';
const KEEP_PART_RE = new RegExp(
  `^(?:undo (?:that|this|it|the rest|everything)(?:,? (?:but|and) |, )keep (?:the )?(?<keep>${TARGET_PHRASE})(?: part)?|(?:keep )?(?:only|just) (?:the )?(?<only>${TARGET_PHRASE}) part|keep (?:only|just) (?:the )?(?<keepOnly>${TARGET_PHRASE}))$`,
  'u',
);
const UNDO_ONLY_RE = new RegExp(`^(?:undo|remove|drop|take off|revert) (?:only |just )?(?:the )?(?<drop>${TARGET_PHRASE})(?: part)?$`, 'u');
const OTHER_SIDE_RE = /^(?:do |apply |put )?(?:(?:the same|it|that|this) )?(?:(?:only|now) )?(?:(?:on|to|for|in) )?(?:the )?(?:other|opposite) (?:side|half|end)(?: instead)?(?<also>,? (?:too|as well|also))?$/u;
const OPPOSITE: Readonly<Record<string, string>> = Object.freeze({
  left: 'right', right: 'left', top: 'bottom', bottom: 'top', upper: 'lower', lower: 'upper',
});
const SIDE_RE = new RegExp(`\\b(?:${SIDE_WORD})\\b`, 'giu');
const SIDE_SCOPE_TARGETS = new Set(['left', 'right', 'top', 'bottom']);
const WORD_FAMILY: Readonly<Record<string, string>> = Object.freeze({
  cropping: 'crop', cropped: 'crop',
  warmer: 'warm', warmth: 'warm',
  cooler: 'cool', coolness: 'cool',
  brighter: 'bright', brightness: 'bright', brighten: 'bright', brightened: 'bright',
  darker: 'dark', darkness: 'dark', darken: 'dark', darkened: 'dark',
  sharper: 'sharp', sharpen: 'sharp', sharpened: 'sharp', sharpness: 'sharp',
  softer: 'soft', soften: 'soft', softened: 'soft',
  blurry: 'blur', blurred: 'blur', blurring: 'blur',
  straighten: 'straight', straightened: 'straight', straightening: 'straight',
  vibrance: 'vibrant',
  saturated: 'saturate', saturation: 'saturate',
});

const wordKey = (word: string): string => WORD_FAMILY[word.toLowerCase()] ?? word.toLowerCase();

function stepMatchesTarget(step: string, target: string): boolean {
  const stepWords = new Set((step.toLowerCase().match(/[a-z]+/gu) ?? []).map(wordKey));
  const targetWords = (target.toLowerCase().match(/[a-z]+/gu) ?? []).map(wordKey);
  return targetWords.length > 0 && targetWords.every(word => stepWords.has(word));
}

function readSingleSide(item: string): Readonly<{ any: boolean; side: string | null }> {
  const matches = item.match(SIDE_RE);
  if (!matches) return { any: false, side: null };
  const sides = new Set(matches.map(side => side.toLowerCase()));
  return { any: true, side: sides.size === 1 ? matches[0]!.toLowerCase() : null };
}

function unwrapUndoStep(item: string): string | null {
  const compound = readCreativeAssignmentCompoundStepsV1(item);
  const lead = compound.steps[0] ? creativeAssignmentFollowUpV1(compound.steps[0]) : null;
  if (lead && (lead.kind === 'undo' || lead.kind === 'first' || lead.kind === 'reset')) {
    return compound.steps.length === 2 && !compound.unboundProtection && !compound.exclusion ? compound.steps[1]! : null;
  }
  return item;
}

function applyToSide(earlier: readonly string[], targetSide: string): string | null {
  let sawSideScope = false;
  for (const rawItem of earlier) {
    const scope = readDraftScopeFollowUpV1(rawItem, 'local');
    if (scope !== null) {
      if (SIDE_SCOPE_TARGETS.has(scope)) sawSideScope = true;
      continue;
    }
    const item = unwrapUndoStep(rawItem);
    if (!item || STRENGTH_ONLY_RE.test(stripConversationalEdgesV1(repairAskSpellingV1(item).text))) continue;
    const { any, side } = readSingleSide(item);
    if (any) return side ? item.replace(SIDE_RE, targetSide) : null;
    if (!sawSideScope) continue;
    const noun = targetSide === 'upper' || targetSide === 'lower' ? 'half' : 'side';
    const placed = `${item.trim()} on the ${targetSide} ${noun}`;
    const check = readCreativeAssignmentCompoundStepsV1(placed);
    return check.steps.length === 1 && !check.unboundProtection && check.exclusion && SIDE_SCOPE_TARGETS.has(check.exclusion.target)
      ? placed : null;
  }
  return null;
}

const COLORS = '(?:white|black|red|orange|yellow|green|blue|purple|pink|brown|gr[ae]y|beige|cream)';
/** "Could the background be white instead of pink": the color it has now is not the one it should get. */
const NOT_THE_OLD_COLOR = new RegExp(`(\\b(?:background|backdrop|bg)\\b[^,.;]*?\\b${COLORS}) (?:instead of|rather than|and not|not) (?:the |that |this )?(?:\\p{L}+ )?${COLORS}\\b`, 'giu');

/**
 * Words that only point back at an earlier request, as the request they stand for: “again” is the last one said again,
 * “less blur” adjusts a background blur, “the same for the right side” and “the other side” reuse the last side named,
 * and “undo that but keep the X” / “only the X part” keeps one step of the last unkept compound wish.
 * `earlier` is newest first. Words that say what to do themselves come back unchanged.
 */
export function resolveAskBackReferenceV1(typed: string, earlier: readonly string[], options?: Readonly<{ unkeptCount?: number }>): string {
  const text = typed.replace(NOT_THE_OLD_COLOR, '$1'), only = onlyWishOfStoryV1(text);
  if (only) return draftsWhole(only) ? only : sayPlainly(only, earlier.length > 0) ?? only;
  const byPlace = sayWishesByPlaceV1(text);
  if (byPlace) return byPlace.join(', ');
  // What Ask drafts whole as it stands needs nobody to say it more plainly: "brighter but not too bright" would lose its limit.
  if (draftsWhole(text)) return resolvePointingWords(text, earlier, options);
  // A sentence with reasons and asides is taken out of its wrapping first; in what is left, "it" and "that" are few.
  const next = earlier[0] && isWrapped(text) ? sayNextPlainly(text, earlier[0]) : null;
  if (next) return next;
  const said = resolvePointingWords(text, earlier, options);
  return said !== text ? said : (earlier[0] ? sayNextPlainly(text, earlier[0]) : null) ?? sayPlainly(text, earlier.length > 0) ?? text;
}

function draftsWhole(text: string): boolean {
  if (text.length > 200) return false;
  const { steps, unboundProtection } = readCreativeAssignmentCompoundStepsV1(text);
  return unboundProtection === null && steps.length > 0 && steps.every(step => canDraftCreativeAssignmentInRegionV1(step));
}

function resolvePointingWords(text: string, earlier: readonly string[], options?: Readonly<{ unkeptCount?: number }>): string {
  const each = sentencesOfMessage(text).length > 1 ? null : sayEachWishInFull(text);
  if (each) return each;
  const repaired = repairAskSpellingV1(text).text;
  const words = stripConversationalEdgesV1(repaired, { keepAdditiveTail: true });
  if (AGAIN_RE.test(words)) return earlier[0] ?? text;
  const blur = BLUR_ADJUST_RE.exec(words);
  if (blur) {
    const anchor = earlier.find(item => !STRENGTH_ONLY_RE.test(stripConversationalEdgesV1(repairAskSpellingV1(item).text)));
    return anchor && isBackgroundBlurOnlyRequestV1(anchor, 'local') ? blur.groups!.amount! : text;
  }
  if (BLUR_LESS_RE.test(words) && /^(?:(?:it's|its|that's|thats|it is|that is) )?(?:not |too )/u.test(words)) {
    const anchor = earlier.find(item => !STRENGTH_ONLY_RE.test(stripConversationalEdgesV1(repairAskSpellingV1(item).text)));
    if (anchor && isBackgroundBlurOnlyRequestV1(anchor, 'local')) return /\btoo blurry\b/u.test(words) ? 'half as much' : 'a bit less';
  }
  if (BLUR_SOFTER_RE.test(words)) {
    const anchor = earlier.find(item => !STRENGTH_ONLY_RE.test(stripConversationalEdgesV1(repairAskSpellingV1(item).text)));
    if (anchor && isBackgroundBlurOnlyRequestV1(anchor, 'local')) return 'a bit more';
  }
  const sameSide = SAME_SIDE_RE.exec(words);
  if (sameSide) {
    return applyToSide(earlier, (sameSide.groups!.same ?? sameSide.groups!.also)!) ?? text;
  }
  const keepPart = KEEP_PART_RE.exec(stripConversationalEdgesV1(repaired, { keepAdditiveTail: true, keepLeadingJust: true }));
  if (keepPart) {
    const unkeptCount = options?.unkeptCount ?? earlier.length;
    if (unkeptCount <= 0 || !earlier[0]) return text;
    const raw = (keepPart.groups!.keep ?? keepPart.groups!.only ?? keepPart.groups!.keepOnly)!;
    if (readDraftScopeFollowUpV1(repaired, 'local') !== null || readDraftScopeFollowUpV1(`only the ${raw}`, 'local') !== null) {
      return text;
    }
    const compound = readCreativeAssignmentCompoundStepsV1(earlier[0]);
    const lead = compound.steps[0] ? creativeAssignmentFollowUpV1(compound.steps[0]) : null;
    if (compound.unboundProtection || compound.exclusion || compound.steps.length < 2
      || (lead && (lead.kind === 'undo' || lead.kind === 'first' || lead.kind === 'reset'))) {
      return text;
    }
    const matched = compound.steps.filter(step => stepMatchesTarget(step, raw));
    return matched.length === 1 ? `undo that and ${matched[0]!}` : text;
  }
  const undoOnly = UNDO_ONLY_RE.exec(stripConversationalEdgesV1(repaired, { keepLeadingJust: true }));
  if (undoOnly) {
    const unkeptCount = options?.unkeptCount ?? earlier.length;
    if (unkeptCount > 0 && earlier[0]) {
      const compound = readCreativeAssignmentCompoundStepsV1(earlier[0]);
      const lead = compound.steps[0] ? creativeAssignmentFollowUpV1(compound.steps[0]) : null;
      if (!compound.unboundProtection && !compound.exclusion && compound.steps.length >= 2
        && !(lead && (lead.kind === 'undo' || lead.kind === 'first' || lead.kind === 'reset'))) {
        const dropped = compound.steps.filter(step => stepMatchesTarget(step, undoOnly.groups!.drop!));
        const kept = compound.steps.filter(step => !stepMatchesTarget(step, undoOnly.groups!.drop!));
        if (dropped.length === 1 && kept.length >= 1) return `undo that and ${kept.join(' and ')}`;
      }
    }
  }
  const other = OTHER_SIDE_RE.exec(words);
  if (!other) {
    // Known scope follow-ups ("only the left side", "only the background") stay as-is for `relocateDraftOperationsToScopeV1`.
    if (readDraftScopeFollowUpV1(repaired, 'local') !== null) return text;
    // "Keep only the mug" stays as-is; "just the legs" / "now the sky too" rewrites to the earlier job on that place.
    if (/^keep (?:only|just) /u.test(stripConversationalEdgesV1(repaired, { keepLeadingJust: true }))) return text;
    // "Too much" / "too much, she looks like a ghost now" after an unkept draft lowers strength by half.
    if (earlier[0] && readTakeBackFollowUp(text)?.kind === 'too-much') {
      return sayFollowUpInFull(text, earlier[0]) ?? 'half as much';
    }
    const direct = sayFollowUpInFull(text, earlier[0] ?? '');
    // "Start over" and "back to the first one" go further back than one step, and Ask reads them itself.
    if (direct === 'undo that' && ['undo', 'first', 'reset'].includes(creativeAssignmentFollowUpV1(repaired)?.kind ?? '')) return text;
    if (direct) return direct;
    const job = earlier.find(item => !isOnDeviceFollowUpSentence(item));
    return job && job !== earlier[0] ? sayFollowUpInFull(text, job) ?? text : text;
  }
  let currentSide: string | null = null;
  for (const rawItem of earlier) {
    const { any, side } = readSingleSide(rawItem);
    if (any) { currentSide = side; break; }
  }
  if (!currentSide) return text;
  const opposite = OPPOSITE[currentSide]!;
  if (other.groups?.also) return applyToSide(earlier, opposite) ?? text;
  return `only the ${opposite} side`;
}
