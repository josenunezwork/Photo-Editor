import type { CreativeAssignmentOperationV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentPropertyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';

export type AskSuggestionKind = CreativeAssignmentOperationV1['kind'];

/** Maximum chips any filtered suggestion row may show under a reply. */
export const ASK_SUGGESTION_LIMIT = 3;

/** What has already happened on this photo in the current thread, used to keep suggestions fresh. */
export type AskSuggestionStack = Readonly<{
  /** Operation kinds already kept on this photo. */
  keptKinds?: Iterable<AskSuggestionKind>;
  /** Operation kinds in the unkept draft currently on this photo. */
  draftKinds?: Iterable<AskSuggestionKind>;
  /** Requests the person discarded in this thread. */
  discarded?: Iterable<string>;
  /** Requests refused for this photo. */
  refused?: Iterable<string>;
  /** Operation kinds already known for discarded requests, when the caller has them. */
  discardedKinds?: Iterable<AskSuggestionKind>;
  /** Operation kinds already known for refused requests, when the caller has them. */
  refusedKinds?: Iterable<AskSuggestionKind>;
}>;

/** Any suggestion surface item (Next chip, starter tile, refusal starter, or plain request entry). */
export type AskFilterableSuggestion = Readonly<{
  text: string;
  /** Operation kinds this suggestion drafts; when omitted, `kind`, `property`, and `text` are checked. */
  kinds?: readonly AskSuggestionKind[];
  kind?: AskSuggestionKind;
  property?: CreativeAssignmentPropertyV1;
}>;

/** Single-operation starter properties; multi-operation mood recipes stay matched by their own words. */
const PROPERTY_KINDS: Readonly<Partial<Record<CreativeAssignmentPropertyV1, readonly AskSuggestionKind[]>>> = Object.freeze({
  temperature: ['temperature'],
  tint: ['temperature'],
  exposure: ['exposure'],
  brightness: ['brightness-contrast'],
  contrast: ['brightness-contrast'],
  vibrance: ['vibrance'],
  saturation: ['vibrance'],
  vivid: ['vibrance'],
  colourPop: ['vibrance'],
  monochrome: ['vibrance'],
  clarity: ['clarity'],
  blur: ['gaussian-blur'],
  sharpen: ['sharpen'],
  vignette: ['vignette'],
  grain: ['film-grain'],
  sepia: ['sepia'],
  glow: ['glow'],
  dreamy: ['glow'],
  shadows: ['shadows-highlights'],
  highlights: ['shadows-highlights'],
  dynamicRange: ['shadows-highlights'],
});

const FLOOR_SHADOW_RE = /\b(?:contact\s+shadow|floor\s+shadow|drop\s+shadow|add\s+(?:a\s+)?(?:soft,?\s+)?(?:natural\s+)?(?:contact\s+)?shadow|shadow\s+under\s+the\s+(?:product|subject))\b/iu;

const PHRASE_KINDS: readonly Readonly<{ kind: AskSuggestionKind; pattern: RegExp; exclude?: RegExp }>[] = Object.freeze([
  { kind: 'temperature', pattern: /\b(?:warm(?:er|th)?|cooler|temperature)\b/iu },
  { kind: 'exposure', pattern: /\b(?:bright(?:er|en|ness)?|dark(?:er|en)?|exposure)\b/iu },
  { kind: 'brightness-contrast', pattern: /\bcontrast\b/iu },
  { kind: 'vibrance', pattern: /\b(?:vibran(?:t|ce)|vivid|saturat(?:ed|ion)|colou?r\s+pop|black\s+and\s+white|monochrome)\b/iu },
  { kind: 'sharpen', pattern: /\bsharp(?:er|en|ness)?\b/iu },
  { kind: 'floor-shadow', pattern: FLOOR_SHADOW_RE },
  { kind: 'shadows-highlights', pattern: /\b(?:shadows?|highlights?)\b/iu, exclude: FLOOR_SHADOW_RE },
  { kind: 'clarity', pattern: /\bclarity\b/iu },
  { kind: 'denoise', pattern: /\b(?:denoise|(?:reduce|remove)\s+noise|noise)\b/iu },
  { kind: 'vignette', pattern: /\bvignette\b/iu },
  { kind: 'film-grain', pattern: /\bgrain\b/iu },
  { kind: 'sepia', pattern: /\bsepia\b/iu },
  { kind: 'glow', pattern: /\bglow\b/iu },
  { kind: 'gaussian-blur', pattern: /\bblur\b/iu },
  { kind: 'crop', pattern: /\bcrop\b/iu },
  { kind: 'straighten', pattern: /\bstraighten\b/iu },
  { kind: 'color-fill', pattern: /\b(?:(?:pure|plain)\s+)?(?:white|transparent)\s+background\b|\bbackground\s+(?:(?:pure|plain)\s+)?(?:white|transparent)\b/iu },
  { kind: 'recolor', pattern: /\brecolou?r\b/iu },
  { kind: 'mark-removal', pattern: /\bremove\s+(?:the\s+)?(?:mark|spot|stain|dust|scratch|blemish|text|label|sticker)\b/iu },
]);

/** Compare request wording the way a person repeats it: case, spacing, and trailing punctuation do not make a new request. */
export function normalizeAskSuggestionWords(text: string): string {
  return text.trim().toLowerCase().replace(/[.!?…]+$/u, '').replace(/\s+/gu, ' ');
}

/** Pure, zero-compiler reading of plain request phrasing to operation kinds so suggestions without metadata still match the stack. */
export function inferAskSuggestionKinds(text: string): readonly AskSuggestionKind[] {
  const normalized = normalizeAskSuggestionWords(text);
  if (!normalized) return [];
  const kinds: AskSuggestionKind[] = [];
  for (const rule of PHRASE_KINDS) {
    if (rule.exclude?.test(normalized)) continue;
    if (rule.pattern.test(normalized)) kinds.push(rule.kind);
  }
  return kinds;
}

function kindsOf(suggestion: AskFilterableSuggestion): readonly AskSuggestionKind[] {
  if (suggestion.kinds && suggestion.kinds.length > 0) return suggestion.kinds;
  if (suggestion.kind) return [suggestion.kind];
  if (suggestion.property) {
    const mapped = PROPERTY_KINDS[suggestion.property];
    if (mapped) return mapped;
  }
  return inferAskSuggestionKinds(suggestion.text);
}

/**
 * Every operation kind recently kept, drafted, discarded, or refused on this photo, deduplicated in order.
 * Feeds the job list's `recent` argument so jobs the person already did or turned down stay out of the way.
 */
export function recentKinds(stack: AskSuggestionStack | null | undefined): readonly AskSuggestionKind[] {
  if (!stack) return [];
  const seen = new Set<AskSuggestionKind>();
  const addAll = (items: Iterable<AskSuggestionKind> | undefined) => {
    if (!items) return;
    for (const kind of items) seen.add(kind);
  };
  addAll(stack.keptKinds);
  addAll(stack.draftKinds);
  addAll(stack.discardedKinds);
  if (stack.discarded) {
    for (const words of stack.discarded) addAll(inferAskSuggestionKinds(words));
  }
  addAll(stack.refusedKinds);
  if (stack.refused) {
    for (const words of stack.refused) addAll(inferAskSuggestionKinds(words));
  }
  return [...seen];
}

/**
 * Drop suggestions whose operation kind is already kept or in the draft, anything discarded in this thread,
 * and anything refused for this photo; cap the result at `limit` (never more than `ASK_SUGGESTION_LIMIT`).
 */
export function filterAskSuggestions<T extends AskFilterableSuggestion>(
  suggestions: readonly T[],
  stack: AskSuggestionStack | null | undefined,
  limit = ASK_SUGGESTION_LIMIT,
): readonly T[] {
  const cap = Math.max(0, Math.min(limit, ASK_SUGGESTION_LIMIT));
  if (cap === 0 || suggestions.length === 0) return [];
  const blockedKinds = new Set<AskSuggestionKind>(recentKinds(stack));
  const blockedWords = new Set<string>();
  const addWords = (items: Iterable<string> | undefined) => {
    if (!items) return;
    for (const words of items) {
      const normalized = normalizeAskSuggestionWords(words);
      if (normalized) blockedWords.add(normalized);
    }
  };
  addWords(stack?.discarded);
  addWords(stack?.refused);

  const kept: T[] = [];
  for (const suggestion of suggestions) {
    const normalized = normalizeAskSuggestionWords(suggestion.text);
    if (normalized && blockedWords.has(normalized)) continue;
    const kinds = kindsOf(suggestion);
    if (kinds.some(kind => blockedKinds.has(kind))) continue;
    kept.push(suggestion);
    if (kept.length >= cap) break;
  }
  return kept;
}
