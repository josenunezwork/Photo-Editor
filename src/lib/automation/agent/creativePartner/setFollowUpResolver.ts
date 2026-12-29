import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { readTakeBackFollowUp } from '@/lib/command/steps/takeBackFollowUp';
import { photoComplaintCorrectionWords } from './namedProblems';
import { repairAskSpellingV1 } from './spellingRepair';
import { creativeAssignmentFollowUpV1 } from './intentCompiler';
import { readDraftScopeFollowUpV1 } from './regions/draftScopeFollowUp';

export interface AskSetTileDescriptor {
  /** 1-based visible position in the review grid (`#1`, `#2`, …). */
  readonly ordinal: number;
  readonly id: string;
  readonly name: string;
  readonly hasFace: boolean;
  readonly isBlurry: boolean;
  readonly matteConfidence: 'high' | 'low' | 'none';
  /** Positive = warmer (more red vs blue); negative = cooler. */
  readonly warmthScore: number;
  /** Linear-light median luminance (`0..1`). */
  readonly brightnessScore: number;
  /** Six hue sextants `[red, yellow, green, cyan, blue, magenta]` (`0..1`). */
  readonly colorRangeFractions?: readonly number[];
  readonly skipped: boolean;
  readonly kept: boolean;
}

export type SetFollowUpAction =
  | { readonly type: 'adjust'; readonly words: string }
  /** `last`: "undo that" / "undo" — the newest change; otherwise the named photos' newest words. */
  | { readonly type: 'undo'; readonly last?: boolean }
  | { readonly type: 'skip'; readonly reasonNote?: string }
  | { readonly type: 'include' };

export interface PendingSetClarification {
  readonly pendingAction: SetFollowUpAction;
  readonly candidateOrdinals: readonly number[];
  readonly originalTargetPhrase: string;
}

export interface SetFollowUpConversationState {
  readonly lastFocusedOrdinals: readonly number[];
  readonly lastChangedOrdinals?: readonly number[];
  readonly pendingClarification: PendingSetClarification | null;
}

export type SetFollowUpTarget = 'ordinal' | 'focus' | 'clarification' | 'attribute' | 'subset' | 'last-changed';

export type SetFollowUpResolution =
  | {
      readonly kind: 'resolved';
      readonly ordinals: readonly number[];
      readonly action: SetFollowUpAction;
      readonly focusOrdinals: readonly number[];
      /**
       * What picked the photos. Only 'ordinal' (explicit numbers: "#2", "the third one", "the last two") reads
       * nothing but the text; 'focus' ("that one", "it") and 'clarification' read the conversation state, and
       * 'attribute', 'subset' and 'last-changed' read the photos, all of which a message still queued may change.
       */
      readonly targetedBy: SetFollowUpTarget;
    }
  | {
      readonly kind: 'whole-set-adjust';
      readonly words: string;
    }
  | { readonly kind: 'photo-area' }
  | {
      readonly kind: 'clarify-once';
      readonly pending: PendingSetClarification;
      readonly candidateOrdinals: readonly number[];
      readonly targetPhrase: string;
    }
  | {
      readonly kind: 'no-matching-tiles';
      readonly reason: 'none-blurry' | 'none-uncertain' | 'no-prior-focus';
      readonly maxOrdinal: number;
    }
  | {
      readonly kind: 'out-of-range';
      readonly requestedOrdinal: number;
      readonly maxOrdinal: number;
    };

const WORD_ORDINALS: Readonly<Record<string, number>> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  eleventh: 11,
  twelfth: 12,
  thirteenth: 13,
  fourteenth: 14,
  fifteenth: 15,
  sixteenth: 16,
  seventeenth: 17,
  eighteenth: 18,
  nineteenth: 19,
  twentieth: 20,
};

const CARDINAL_COUNTS: Readonly<Record<string, number>> = {
  two: 2,
  three: 3,
  four: 4,
  five: 5,
};

const HUE_WORD_TO_SEXTANT: Readonly<Record<string, number>> = {
  red: 0,
  crimson: 0,
  scarlet: 0,
  orange: 0,
  yellow: 1,
  gold: 1,
  golden: 1,
  green: 2,
  olive: 2,
  cyan: 3,
  teal: 3,
  turquoise: 3,
  blue: 4,
  navy: 4,
  cobalt: 4,
  purple: 5,
  violet: 5,
  magenta: 5,
  pink: 5,
};

/** A change told to go everywhere ("a bit less on all"): the words without it are the whole-set change they name. */
const WHOLE_SET_TAIL = /\s+(?:on|for|to|in|across)\s+(?:all(?:\s+of\s+(?:them|these|those|the\s+(?:photos|drafts)))?|all\s+(?:the\s+)?(?:photos|drafts|images)|everything|every\s?one|every\s+(?:photo|draft|image)|each(?:\s+(?:one|photo|draft))?|them(?:\s+all)?|these|the\s+(?:whole\s+)?(?:set|lot))$/iu;
const THE_REST = '(?:all\\s+)?(?:the\\s+)?(?:rest|others?|other\\s+(?:ones|photos|two|drafts))(?:\\s+(?:as\\s+(?:they\\s+are|it\\s+is)))?';
/** "…, keep the rest": said beside a photo that goes back. */
const AND_THE_REST = new RegExp(`(?:^(?:keep|leave)\\s+${THE_REST}[,;]?\\s+(?:(?:but|and|only|just)\\s+)*|(?:[,;]\\s*|\\s+)(?:(?:but|and)\\s+)?(?:keep|leave)\\s+${THE_REST}$)`, 'iu');
const KEEPS_THE_REST = new RegExp(`\\bkeep\\s+${THE_REST}`, 'iu');
const GOES_BACK = /^(?:(?:put|take|bring|turn|change|set|get)\s+)?(.+?)\s+back(?:\s+(?:to|as|how|the\s+way)\b.*)?$/iu;

/** "The third one back, keep the rest" also says that the others are to be kept. */
export const keepsTheRest = (text: string): boolean => KEEPS_THE_REST.test(text) && AND_THE_REST.test(stripConversationalEdgesV1(text));

/** Leaving a photo out in passing: "not this one", "all but #3", "leave the mug alone". */
const LEAVE_OUT = /^(?:(?:but\s+|just\s+)?not|except(?:\s+for)?|(?:all|everything|every\s?one)\s+(?:but|except(?:\s+for)?)|leave|don't\s+(?:change|touch|do|edit)|do\s+not\s+(?:change|touch|do|edit))\s+(.+?)(?:\s+(?:alone|out|be|as\s+(?:it\s+is|is|it\s+was|they\s+are)))?$/iu;

const UNPROVABLE_OBJECT_NOUNS = new Set([
  'shoe', 'shoes', 'sneaker', 'sneakers', 'boot', 'boots', 'heel', 'heels',
  'bag', 'handbag', 'backpack', 'purse', 'wallet',
  'bottle', 'jar', 'can', 'mug', 'cup', 'glass', 'vase', 'bowl', 'plate',
  'watch', 'ring', 'necklace', 'bracelet', 'earring', 'glasses', 'sunglasses',
  'shirt', 'jacket', 'coat', 'dress', 'hat', 'cap', 'sweater', 'hoodie', 'pants',
  'chair', 'lamp', 'table', 'sofa', 'candle', 'book', 'box', 'camera', 'phone',
  'dog', 'cat', 'car', 'bike', 'flower', 'plant',
]);

function medianValue(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function normalizeAdjustmentWords(raw: string): string {
  // "2 is blurry" states a fault; read without its verb, "blurry" would ask for blur.
  const corrected = photoComplaintCorrectionWords(raw);
  if (corrected !== raw) return corrected;
  const cleaned = raw
    .replace(/^(?:is|are|looks?|feels?|seems?|came out|turned out)\s+/iu, '')
    .replace(/\s+(?:only|instead|please)$/iu, '')
    .trim();
  const complaint = photoComplaintCorrectionWords(cleaned);
  return complaint ?? cleaned;
}

function parsePureOrdinalReply(text: string, maxOrdinal: number): {
  readonly ordinals: readonly number[];
  readonly outOfRange?: number;
} | null {
  const trimmed = text
    .toLowerCase()
    .replace(/^(?:tile|photo|image|number|no\.?|item)\s+/iu, '')
    .replace(/^(?:the\s+)/iu, '')
    .replace(/\s+(?:one|photo|tile|image)$/iu, '')
    .trim();

  if (trimmed === 'last') {
    return maxOrdinal >= 1 ? { ordinals: [maxOrdinal] } : null;
  }
  if (WORD_ORDINALS[trimmed] !== undefined) {
    const n = WORD_ORDINALS[trimmed]!;
    return n > maxOrdinal ? { ordinals: [], outOfRange: n } : { ordinals: [n] };
  }
  if (/^(?:#?\d{1,4}(?:st|nd|rd|th)?)(?:\s*(?:,|and|&)\s*#?\d{1,4}(?:st|nd|rd|th)?)*$/iu.test(trimmed)) {
    const matches = [...trimmed.matchAll(/#?(\d{1,4})(?:st|nd|rd|th)?/giu)].map(m => Number(m[1]));
    if (matches.length === 0) return null;
    const bad = matches.find(n => n < 1 || n > maxOrdinal);
    if (bad !== undefined) return { ordinals: [], outOfRange: bad };
    return { ordinals: [...new Set(matches)] };
  }
  return null;
}

function extractExplicitOrdinals(targetPhrase: string, maxOrdinal: number): {
  readonly ordinals: readonly number[];
  readonly outOfRange?: number;
} | null {
  const lower = targetPhrase.toLowerCase().trim();

  const firstCount = /^(?:the\s+)?first\s+(two|three|four|five|\d{1,4})(?:\s+(?:ones?|photos?|tiles?|images?))?$/iu.exec(lower);
  if (firstCount) {
    const count = CARDINAL_COUNTS[firstCount[1]!] ?? Number(firstCount[1]);
    if (Number.isInteger(count) && count >= 1) {
      if (count > maxOrdinal) return { ordinals: [], outOfRange: count };
      return { ordinals: Array.from({ length: count }, (_, idx) => idx + 1) };
    }
  }

  const lastCount = /^(?:the\s+)?last\s+(two|three|four|five|\d{1,4})(?:\s+(?:ones?|photos?|tiles?|images?))?$/iu.exec(lower);
  if (lastCount) {
    const count = CARDINAL_COUNTS[lastCount[1]!] ?? Number(lastCount[1]);
    if (Number.isInteger(count) && count >= 1) {
      if (count > maxOrdinal) return { ordinals: [], outOfRange: count };
      return { ordinals: Array.from({ length: count }, (_, idx) => maxOrdinal - count + 1 + idx) };
    }
  }

  if (/^(?:the\s+)?last(?:\s+(?:one|photo|tile|image))?$/iu.test(lower)) {
    return maxOrdinal >= 1 ? { ordinals: [maxOrdinal] } : null;
  }

  for (const [word, ord] of Object.entries(WORD_ORDINALS)) {
    if (new RegExp(`^(?:the\\s+)?${word}(?:\\s+(?:one|photo|tile|image|product|portrait))?$`, 'iu').test(lower)) {
      return ord > maxOrdinal ? { ordinals: [], outOfRange: ord } : { ordinals: [ord] };
    }
  }

  if (/^(?:(?:photos?|tiles?|images?|numbers?|items?)\s+)?#?\d{1,4}(?:st|nd|rd|th)?(?:\s*(?:,|and|&)\s*#?\d{1,4}(?:st|nd|rd|th)?)*(?:\s+(?:ones?|photos?|tiles?|images?))?$/iu.test(lower)) {
    const nums = [...lower.matchAll(/#?(\d{1,4})(?:st|nd|rd|th)?/giu)].map(m => Number(m[1]));
    if (nums.length > 0) {
      const bad = nums.find(n => n < 1 || n > maxOrdinal);
      if (bad !== undefined) return { ordinals: [], outOfRange: bad };
      return { ordinals: [...new Set(nums)] };
    }
  }

  const nthOne = /^(?:the\s+)?(\d{1,4})(?:st|nd|rd|th)(?:\s+(?:one|photo|tile|image|product|portrait))?$/iu.exec(lower);
  if (nthOne) {
    const n = Number(nthOne[1]);
    return n < 1 || n > maxOrdinal ? { ordinals: [], outOfRange: n } : { ordinals: [n] };
  }

  return null;
}

function resolveAttributeTarget(
  targetPhrase: string,
  tiles: readonly AskSetTileDescriptor[],
):
  | { readonly status: 'unique'; readonly ordinals: readonly number[] }
  | { readonly status: 'ambiguous'; readonly candidates: readonly number[] }
  | null {
  const lower = targetPhrase.toLowerCase().trim();
  const activeTiles = tiles.filter(t => !t.skipped);
  const pool = activeTiles.length > 0 ? activeTiles : tiles;
  if (pool.length === 0) return null;

  // 0. The photos' own names, which the person reads under each one: "the honey jar", "the mugs".
  const named = /^the\s+([\p{L}\p{N}' -]{2,60})$/u.exec(lower)?.[1]?.replace(/\s+(?:one|photo|image|draft)s?$/u, '').trim();
  if (named) {
    const nameOf = (tile: AskSetTileDescriptor) => ` ${tile.name.toLowerCase().replace(/\.[a-z]{3,4}$/u, '').replace(/[^\p{L}\p{N}']+/gu, ' ').trim()} `;
    const exact = tiles.filter(tile => nameOf(tile).includes(` ${named} `));
    if (exact.length === 1) return { status: 'unique', ordinals: [exact[0]!.ordinal] };
    const singular = named.replace(/s$/u, '');
    const plural = named === singular ? [] : tiles.filter(tile => nameOf(tile).includes(` ${singular} `) || nameOf(tile).includes(` ${named} `));
    if (plural.length > 0) return { status: 'unique', ordinals: plural.map(tile => tile.ordinal) };
  }

  // 1. Measured warmth / coolness / brightness / darkness descriptors.
  const metricMatch = /^(?:the\s+)?(warmest|coolest|coldest|brightest|lightest|darkest|warm|warmer|cool|cooler|cold|bright|brighter|dark|darker)\s+(?:one|photo|tile|image|portrait|product)(s?)$/iu.exec(
    lower,
  );
  if (metricMatch) {
    const adj = metricMatch[1]!.toLowerCase();
    const isWarmAxis = adj.startsWith('warm') || adj.startsWith('cool') || adj.startsWith('cold');
    const wantHigh = adj.startsWith('warm') || adj.startsWith('bright') || adj.startsWith('light');
    const isSuperlative = adj.endsWith('est');

    const scored = pool.map(tile => ({
      ordinal: tile.ordinal,
      score: isWarmAxis ? tile.warmthScore : tile.brightnessScore,
    }));
    scored.sort((a, b) => (wantHigh ? b.score - a.score : a.score - b.score));

    if (scored.length === 1) {
      return { status: 'unique', ordinals: [scored[0]!.ordinal] };
    }

    if (isSuperlative) {
      const gap = Math.abs(scored[0]!.score - scored[1]!.score);
      if (gap >= 0.02) {
        return { status: 'unique', ordinals: [scored[0]!.ordinal] };
      }
      const tied = scored
        .filter(item => Math.abs(item.score - scored[0]!.score) < 0.02)
        .map(item => item.ordinal);
      return { status: 'ambiguous', candidates: tied };
    }

    const med = medianValue(scored.map(s => s.score));
    const threshold = isWarmAxis ? 0.035 : 0.055;
    const standouts = scored.filter(s => (wantHigh ? s.score - med >= threshold : med - s.score >= threshold));
    // "The dark ones" means every one that stands out; "the dark one" asks which when several do.
    if (standouts.length === 1 || (standouts.length > 1 && metricMatch[2] !== '')) {
      return { status: 'unique', ordinals: standouts.map(s => s.ordinal).sort((a, b) => a - b) };
    }
    if (standouts.length > 1) {
      return { status: 'ambiguous', candidates: standouts.map(s => s.ordinal) };
    }
    return { status: 'ambiguous', candidates: tiles.map(t => t.ordinal) };
  }

  // 2. Descriptive object/colour phrase, e.g. "the one with the red shoe", "the red shoe", "the blue bottle".
  const descriptiveMatch = /^(?:the\s+(?:one|photo|image|product|portrait)\s+(?:with|of|showing)\s+)?(?:the\s+|a\s+)?([a-z0-9 -]{2,48})$/iu.exec(
    lower,
  );
  if (descriptiveMatch) {
    const tokens = descriptiveMatch[1]!
      .toLowerCase()
      .split(/[\s-]+/u)
      .filter(tok => tok.length >= 2 && !['the', 'one', 'with', 'and', 'photo', 'image'].includes(tok));

    const hasObjectNoun = tokens.some(tok => UNPROVABLE_OBJECT_NOUNS.has(tok));
    const hueToken = tokens.find(tok => HUE_WORD_TO_SEXTANT[tok] !== undefined);

    if (tokens.length > 0 && (hasObjectNoun || hueToken)) {
      // Only resolve automatically if the user-visible tile title uniquely names every token.
      const titleMatches = tiles.filter(tile => {
        const titleTokens = tile.name.toLowerCase().replace(/[^a-z0-9]+/gu, ' ');
        return tokens.every(tok => new RegExp(`\\b${tok}s?\\b`, 'iu').test(titleTokens));
      });
      if (titleMatches.length === 1) {
        return { status: 'unique', ordinals: [titleMatches[0]!.ordinal] };
      }

      // Narrow candidate hints by measured hue sextant when available, without guessing object identity.
      if (hueToken !== undefined) {
        const sextant = HUE_WORD_TO_SEXTANT[hueToken]!;
        const hueCandidates = tiles
          .filter(tile => (tile.colorRangeFractions?.[sextant] ?? 0) >= 0.08)
          .map(tile => tile.ordinal);
        if (hueCandidates.length === 1 && !hasObjectNoun) {
          return { status: 'unique', ordinals: hueCandidates };
        }
        if (hueCandidates.length > 0) {
          return { status: 'ambiguous', candidates: hueCandidates };
        }
      }

      return { status: 'ambiguous', candidates: tiles.map(t => t.ordinal) };
    }
  }

  return null;
}

/** "This one" with no photo named before it: the question lists every number, and its answer completes the change. */
function askWhich(pendingAction: SetFollowUpAction, targetPhrase: string, maxOrdinal: number): SetFollowUpResolution {
  const candidateOrdinals = Array.from({ length: maxOrdinal }, (_, index) => index + 1);
  return { kind: 'clarify-once', pending: { pendingAction, candidateOrdinals, originalTargetPhrase: targetPhrase }, candidateOrdinals, targetPhrase };
}

/**
 * Resolves a follow-up instruction against the numbered review grid (`1..N`), measured photo
 * attributes, or conversation focus. Ambiguous or unprovable object descriptions ask once with
 * tile numbers rather than guessing.
 */
export function resolveSetFollowUp(
  rawText: string,
  tiles: readonly AskSetTileDescriptor[],
  state: SetFollowUpConversationState,
): SetFollowUpResolution | null {
  if (typeof rawText !== 'string' || !rawText.trim() || tiles.length === 0) return null;
  const spoken = stripConversationalEdgesV1(repairAskSpellingV1(rawText).text);
  const text = spoken.replace(WHOLE_SET_TAIL, '') || spoken;
  if (!text) return null;
  const maxOrdinal = tiles.length;

  // "The third one back, keep the rest": a kept photo is undone, a draft is left out. What is kept besides is the caller's.
  const alone = text.replace(AND_THE_REST, '').trim(), back = extractExplicitOrdinals(GOES_BACK.exec(alone)?.[1] ?? '', maxOrdinal);
  if (back?.outOfRange !== undefined) return { kind: 'out-of-range', requestedOrdinal: back.outOfRange, maxOrdinal };
  if (back) return { kind: 'resolved', ordinals: back.ordinals, action: { type: tiles.some(tile => tile.kept && back.ordinals.includes(tile.ordinal)) ? 'undo' : 'skip' }, focusOrdinals: back.ordinals, targetedBy: 'ordinal' };
  if (alone && alone !== text) return resolveSetFollowUp(alone, tiles, state);

  // 0. If answering a single-turn clarification with a tile number or ordinal, complete the pending action.
  if (state.pendingClarification) {
    const reply = parsePureOrdinalReply(text, maxOrdinal);
    if (reply) {
      if (reply.outOfRange !== undefined) {
        return { kind: 'out-of-range', requestedOrdinal: reply.outOfRange, maxOrdinal };
      }
      return {
        kind: 'resolved',
        ordinals: reply.ordinals,
        action: state.pendingClarification.pendingAction,
        focusOrdinals: reply.ordinals,
        targetedBy: 'clarification',
      };
    }
  }

  const follow = creativeAssignmentFollowUpV1(text);
  const undoNewest = (): SetFollowUpResolution => {
    const eligible = tiles.filter(tile => !tile.skipped);
    const ordinals = eligible.filter(tile => state.lastChangedOrdinals?.includes(tile.ordinal) ?? !tile.kept).map(tile => tile.ordinal);
    return { kind: 'resolved', ordinals, action: { type: 'undo', last: true }, focusOrdinals: ordinals, targetedBy: 'last-changed' };
  };
  if (follow?.kind === 'undo' && !/^undo it$/u.test(text)) return undoNewest();
  if (follow && follow.kind !== 'first' && follow.kind !== 'reset' && follow.kind !== 'undo') return { kind: 'whole-set-adjust', words: text };
  if (readDraftScopeFollowUpV1(text, 'local') !== null) return { kind: 'photo-area' };

  // 1. Skip blurry / uncertain subsets.
  if (/^(?:skip|exclude|leave out|drop|omit|don't keep|do not keep)\s+(?:all\s+)?(?:the\s+)?(?:blurry|out[- ]of[- ]focus|soft|unsharp)\s+(?:ones?|photos?|images?)$/iu.test(text)) {
    const blurry = tiles.filter(t => t.isBlurry).map(t => t.ordinal);
    if (blurry.length === 0) {
      return { kind: 'no-matching-tiles', reason: 'none-blurry', maxOrdinal };
    }
    return {
      kind: 'resolved',
      ordinals: blurry,
      action: { type: 'skip', reasonNote: 'Skipped — blurry' },
      focusOrdinals: blurry,
      targetedBy: 'subset',
    };
  }

  if (/^(?:skip|exclude|leave out|drop|omit)\s+(?:all\s+)?(?:the\s+)?(?:uncertain|low[- ]confidence|needs?[- ]a[- ]check)\s+(?:ones?|photos?|images?)$/iu.test(text)) {
    const uncertain = tiles.filter(t => t.matteConfidence === 'low').map(t => t.ordinal);
    if (uncertain.length === 0) {
      return { kind: 'no-matching-tiles', reason: 'none-uncertain', maxOrdinal };
    }
    return {
      kind: 'resolved',
      ordinals: uncertain,
      action: { type: 'skip', reasonNote: 'Skipped — low-confidence matte' },
      focusOrdinals: uncertain,
      targetedBy: 'subset',
    };
  }

  // 2. Undo / revert per photo ("undo that one only", "undo #3", "revert the third one").
  const undoMatch = /^(?:undo|revert|restore|reset|put back)\s+(.+?)(?:\s+only|\s+alone|\s+just)?$/iu.exec(text);
  if (undoMatch) {
    const targetPhrase = undoMatch[1]!.replace(/^only\s+/iu, '').trim();
    if (/^(?:that|this)\s+(?:one|photo|tile|image)$/iu.test(targetPhrase) || /^it$/iu.test(targetPhrase)) {
      if (state.lastFocusedOrdinals.length === 0) {
        return { kind: 'no-matching-tiles', reason: 'no-prior-focus', maxOrdinal };
      }
      return {
        kind: 'resolved',
        ordinals: state.lastFocusedOrdinals,
        action: { type: 'undo' },
        focusOrdinals: state.lastFocusedOrdinals,
        targetedBy: 'focus',
      };
    }
    const ord = extractExplicitOrdinals(targetPhrase, maxOrdinal);
    if (ord) {
      if (ord.outOfRange !== undefined) {
        return { kind: 'out-of-range', requestedOrdinal: ord.outOfRange, maxOrdinal };
      }
      return {
        kind: 'resolved',
        ordinals: ord.ordinals,
        action: { type: 'undo' },
        focusOrdinals: ord.ordinals,
        targetedBy: 'ordinal',
      };
    }
    const attr = resolveAttributeTarget(targetPhrase, tiles);
    if (attr?.status === 'unique') {
      return {
        kind: 'resolved',
        ordinals: attr.ordinals,
        action: { type: 'undo' },
        focusOrdinals: attr.ordinals,
        targetedBy: 'attribute',
      };
    }
    if (attr?.status === 'ambiguous') {
      const pending: PendingSetClarification = {
        pendingAction: { type: 'undo' },
        candidateOrdinals: attr.candidates,
        originalTargetPhrase: targetPhrase,
      };
      return { kind: 'clarify-once', pending, candidateOrdinals: attr.candidates, targetPhrase };
    }
  }

  // 3. Skip / include specific target(s) ("skip #4", "skip the third one", "include #4").
  const leftOut = LEAVE_OUT.exec(text);
  const skipIncludeMatch = leftOut ? [text, 'skip', leftOut[1]!] : /^(skip|exclude|leave out|omit|include|keep)\s+(.+?)(?:\s+only)?$/iu.exec(text);
  if (skipIncludeMatch && !/^keep\s+all$/iu.test(text)) {
    const verb = skipIncludeMatch[1]!.toLowerCase();
    const isInclude = verb === 'include' || verb === 'keep';
    const action: SetFollowUpAction = isInclude ? { type: 'include' } : { type: 'skip' };
    const targetPhrase = skipIncludeMatch[2]!.trim();

    if (/^(?:that|this)(?:\s+(?:one|photo|tile|image|draft))?$/iu.test(targetPhrase)) {
      if (state.lastFocusedOrdinals.length === 0) return askWhich(action, targetPhrase, maxOrdinal);
      return {
        kind: 'resolved',
        ordinals: state.lastFocusedOrdinals,
        action,
        focusOrdinals: state.lastFocusedOrdinals,
        targetedBy: 'focus',
      };
    }
    const ord = extractExplicitOrdinals(targetPhrase, maxOrdinal);
    if (ord) {
      if (ord.outOfRange !== undefined) {
        return { kind: 'out-of-range', requestedOrdinal: ord.outOfRange, maxOrdinal };
      }
      return { kind: 'resolved', ordinals: ord.ordinals, action, focusOrdinals: ord.ordinals, targetedBy: 'ordinal' };
    }
    const attr = resolveAttributeTarget(targetPhrase, tiles);
    if (attr?.status === 'unique') {
      return { kind: 'resolved', ordinals: attr.ordinals, action, focusOrdinals: attr.ordinals, targetedBy: 'attribute' };
    }
    if (attr?.status === 'ambiguous') {
      const pending: PendingSetClarification = {
        pendingAction: action,
        candidateOrdinals: attr.candidates,
        originalTargetPhrase: targetPhrase,
      };
      return { kind: 'clarify-once', pending, candidateOrdinals: attr.candidates, targetPhrase };
    }
  }

  // "No wait, change it back" takes back the newest change, as "undo that" does.
  const takesBack = follow ? null : readTakeBackFollowUp(rawText);
  if (takesBack?.kind === 'take-back' && takesBack.keepOpen === null) return undoNewest();

  // 4. Targeted adjustment / complaint:
  //    - "<target> is too warm" / "<target> looks too dark" / "<target>: cooler"
  //    - "make <target> cooler" / "cool down <target>" / "brighten <target>"
  let targetPhrase: string | null = null;
  let rawAdjustment: string | null = null;

  const subjectPredicate = /^(.+?)\s+(?:is|are|looks?|feels?|seems?|came out|turned out)\s+(.+)$/iu.exec(text);
  if (subjectPredicate) {
    targetPhrase = subjectPredicate[1]!.trim();
    rawAdjustment = `is ${subjectPredicate[2]!.trim()}`;
  }

  if (!targetPhrase) {
    const makeTargetAdj = /^make\s+(the\s+.+?|that\s+one|photo\s+#?\d{1,4}|tile\s+#?\d{1,4}|#\d{1,4})\s+((?:a\s+(?:little|bit|touch)\s+|slightly\s+|much\s+)?(?:warmer|cooler|colder|brighter|lighter|darker|softer|sharper|more\s+[a-z -]+|less\s+[a-z -]+))$/iu.exec(
      text,
    );
    if (makeTargetAdj) {
      targetPhrase = makeTargetAdj[1]!.trim();
      rawAdjustment = `make it ${makeTargetAdj[2]!.trim()}`;
    }
  }

  if (!targetPhrase) {
    const verbTarget = /^(brighten|lighten|darken|warm(?:\s+up)?|cool(?:\s+down)?|soften|sharpen)\s+(the\s+.+?|that\s+one|photo\s+#?\d{1,4}|tile\s+#?\d{1,4}|#\d{1,4})(?:\s+(a\s+(?:bit|little)|slightly|a\s+lot))?$/iu.exec(
      text,
    );
    if (verbTarget) {
      targetPhrase = verbTarget[2]!.trim();
      rawAdjustment = `${verbTarget[1]!.trim()}${verbTarget[3] ? ` ${verbTarget[3].trim()}` : ''}`;
    }
  }

  if (!targetPhrase) {
    const prepTarget = /^(.+?)\s+(?:on|for|in)\s+(the\s+.+?|that\s+one|photo\s+#?\d{1,4}|tile\s+#?\d{1,4}|#\d{1,4})(?:\s+only)?$/iu.exec(
      text,
    );
    if (prepTarget) {
      rawAdjustment = prepTarget[1]!.trim();
      targetPhrase = prepTarget[2]!.trim();
    }
  }

  if (targetPhrase && rawAdjustment) {
    const words = normalizeAdjustmentWords(rawAdjustment);
    const action: SetFollowUpAction = { type: 'adjust', words };

    if (/^(?:that|this)(?:\s+(?:one|photo|tile|image|draft))?$/iu.test(targetPhrase)) {
      if (state.lastFocusedOrdinals.length === 0) return askWhich(action, targetPhrase, maxOrdinal);
      return {
        kind: 'resolved',
        ordinals: state.lastFocusedOrdinals,
        action,
        focusOrdinals: state.lastFocusedOrdinals,
        targetedBy: 'focus',
      };
    }

    const ord = extractExplicitOrdinals(targetPhrase, maxOrdinal);
    if (ord) {
      if (ord.outOfRange !== undefined) {
        return { kind: 'out-of-range', requestedOrdinal: ord.outOfRange, maxOrdinal };
      }
      return { kind: 'resolved', ordinals: ord.ordinals, action, focusOrdinals: ord.ordinals, targetedBy: 'ordinal' };
    }

    const attr = resolveAttributeTarget(targetPhrase, tiles);
    if (attr?.status === 'unique') {
      return { kind: 'resolved', ordinals: attr.ordinals, action, focusOrdinals: attr.ordinals, targetedBy: 'attribute' };
    }
    if (attr?.status === 'ambiguous') {
      const pending: PendingSetClarification = {
        pendingAction: action,
        candidateOrdinals: attr.candidates,
        originalTargetPhrase: targetPhrase,
      };
      return { kind: 'clarify-once', pending, candidateOrdinals: attr.candidates, targetPhrase };
    }
  }

  // 5. Bare target phrase mentioned alone ("the warm one", "the one with the red shoe") -> ask or focus.
  const bareAttr = resolveAttributeTarget(text, tiles);
  if (bareAttr?.status === 'unique') {
    return {
      kind: 'resolved',
      ordinals: bareAttr.ordinals,
      action: { type: 'include' },
      focusOrdinals: bareAttr.ordinals,
      targetedBy: 'attribute',
    };
  }
  if (bareAttr?.status === 'ambiguous') {
    const pending: PendingSetClarification = {
      pendingAction: { type: 'include' },
      candidateOrdinals: bareAttr.candidates,
      originalTargetPhrase: text,
    };
    return { kind: 'clarify-once', pending, candidateOrdinals: bareAttr.candidates, targetPhrase: text };
  }

  // 6. Whole-set steering follow-up ("a bit warmer", "slightly brighter", "less warmth").
  if (/^(?:(?:a\s+(?:little|bit|touch)\s+|slightly\s+|much\s+)?(?:warmer|cooler|brighter|darker|more\s+contrast|less\s+contrast|less\s+warmth|more\s+warmth)|make\s+(?:them|these)(?:\s+all)?\s+.+)$/iu.test(text)) {
    const stripped = text.replace(/^make\s+(?:them|these)(?:\s+all)?\s+/iu, 'make it ');
    return { kind: 'whole-set-adjust', words: normalizeAdjustmentWords(stripped) };
  }

  return null;
}

/**
 * One follow-up instruction on a set review's append-only log: words for every photo (`'all'`) or for numbered
 * photos. Entries are never removed or reordered; Undo only marks them.
 */
export interface SetFollowUpLogEntry {
  readonly seq: number;
  readonly target: 'all' | readonly number[];
  readonly words: string;
  /** The whole entry no longer applies ("undo that", or words that changed no photo). */
  undone: boolean;
  /** Photos the entry does not apply to: photos already kept when it was given, and "undo #N" for that photo alone. */
  readonly excluded: number[];
}

/** The set review's follow-up words: the only record of which words are in effect on which photo. */
export interface SetFollowUpLog {
  nextSeq: number;
  readonly entries: SetFollowUpLogEntry[];
}

export const emptySetFollowUpLog = (): SetFollowUpLog => ({ nextSeq: 0, entries: [] });

function entryAppliesTo(entry: SetFollowUpLogEntry, ordinal: number): boolean {
  return !entry.undone && !entry.excluded.includes(ordinal) && (entry.target === 'all' || entry.target.includes(ordinal));
}

/**
 * The entry still applies to some photo. With `count` (the set's photos) a whole-set entry every photo of which was
 * excluded ("undo #N" on each) is no longer in effect; without it a whole-set entry counts as live.
 */
function entryIsLive(entry: SetFollowUpLogEntry, count?: number): boolean {
  if (entry.undone) return false;
  if (entry.target !== 'all') return entry.target.some(ordinal => !entry.excluded.includes(ordinal));
  return count === undefined || Array.from({ length: count }, (_, i) => i + 1).some(ordinal => !entry.excluded.includes(ordinal));
}

/** The words in effect on photo `ordinal`: every live entry that applies to it, in the order given. */
export function wordsFor(ordinal: number, log: SetFollowUpLog): string[] {
  return log.entries.filter(entry => entryAppliesTo(entry, ordinal)).sort((a, b) => a.seq - b.seq).map(entry => entry.words);
}

/** Appends words for every photo or for the numbered photos; `excluded` names photos they never apply to. */
export function appendSetFollowUpWords(
  log: SetFollowUpLog,
  target: 'all' | readonly number[],
  words: string,
  excluded: readonly number[] = [],
): SetFollowUpLogEntry {
  const entry: SetFollowUpLogEntry = {
    seq: log.nextSeq++,
    target: target === 'all' ? 'all' : [...target],
    words,
    undone: false,
    excluded: [...excluded],
  };
  log.entries.push(entry);
  return entry;
}

/** Words that changed no photo leave effect, as if never given. */
export function withdrawSetFollowUpWords(entry: SetFollowUpLogEntry): void {
  entry.undone = true;
}

/**
 * The newest words in effect on any of `count` photos, read from the log as it stands, never from a snapshot taken
 * when the words were given: their place in the log's order (`seq`) and the photos they apply to. Null when no
 * words are in effect.
 */
export function newestLiveSetFollowUp(log: SetFollowUpLog, count: number): { readonly seq: number; readonly ordinals: number[] } | null {
  const newest = [...log.entries].sort((a, b) => b.seq - a.seq).find(entry => entryIsLive(entry, count)) ?? null;
  if (!newest) return null;
  return { seq: newest.seq, ordinals: Array.from({ length: count }, (_, i) => i + 1).filter(ordinal => entryAppliesTo(newest, ordinal)) };
}

/** The photos "undo that" would take words back from now (see newestLiveSetFollowUp). Null when no words are in effect. */
export function newestLiveSetFollowUpOrdinals(log: SetFollowUpLog, count: number): number[] | null {
  return newestLiveSetFollowUp(log, count)?.ordinals ?? null;
}

/**
 * A change made outside the log (a Keep) takes the next place in the log's order, so "undo that" can tell which
 * of the newest words and the newest Keep came last.
 */
export function reserveSetFollowUpSeq(log: SetFollowUpLog): number {
  return log.nextSeq++;
}

/** "undo that": marks the newest live entry undone. Returns it, or null when no words are in effect. */
export function undoNewestSetFollowUp(log: SetFollowUpLog, count?: number): SetFollowUpLogEntry | null {
  const newest = [...log.entries].sort((a, b) => b.seq - a.seq).find(entry => entryIsLive(entry, count)) ?? null;
  if (newest) newest.undone = true;
  return newest;
}

/**
 * "undo #N": the newest entry in effect on photo N, compared by `seq` across whole-set and numbered words, stops
 * applying to N. Other photos keep it. Returns the entry, or null when N has no words in effect.
 */
export function undoNewestSetFollowUpFor(log: SetFollowUpLog, ordinal: number, count?: number): SetFollowUpLogEntry | null {
  const newest = [...log.entries].sort((a, b) => b.seq - a.seq).find(entry => entryAppliesTo(entry, ordinal)) ?? null;
  if (!newest) return null;
  newest.excluded.push(ordinal);
  if (!entryIsLive(newest, count)) newest.undone = true;
  return newest;
}
