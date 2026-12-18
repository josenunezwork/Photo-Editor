import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { ASK_COPY } from './askCopy';
import { ASK_NEXT_WORDS_COPY } from './askNextWordsCopy';
import { ASK_SUGGESTION_LIMIT, filterAskSuggestions, type AskSuggestionStack } from './askSuggestionFilter';

/** The family's kind names; a later lane draws one glyph per name, this module only carries it. */
export type AskNextGlyph = 'remove' | 'add' | 'relight' | 'recolour' | 'background' | 'cleanUp' | 'reframe' | 'tone' | 'retry';

/** One next step. `edit-words` writes `text` into the box; every other id sends `text` through the box's own path. */
export type AskNextWord = Readonly<{ id: string; label: string; text: string; glyph: AskNextGlyph | null }>;

type Suggestion = AskNextWord & Readonly<{ kinds: readonly OperationKind[] }>;
type OperationKind = CreativeAssignmentOperationV1['kind'];

const suggestion = (id: keyof typeof ASK_NEXT_WORDS_COPY, text: string, kinds: readonly OperationKind[], glyph: AskNextGlyph): Suggestion =>
  Object.freeze({ id, label: ASK_NEXT_WORDS_COPY[id], text, glyph, kinds: Object.freeze(kinds) });

/**
 * Plain requests the on-device reader serves word for word. `kinds` is what each one drafts, so a step that would repeat
 * a change already in the graph is never offered; the test runs every text through the reader and compares.
 */
export const ASK_NEXT_SUGGESTIONS = Object.freeze({
  brighter: suggestion('brighter', 'Make it brighter', ['exposure'], 'relight'),
  warmer: suggestion('warmer', 'Make it warmer', ['temperature'], 'tone'),
  contrast: suggestion('contrast', 'Increase contrast', ['brightness-contrast'], 'tone'),
  vibrant: suggestion('vibrant', 'Make it more vibrant', ['vibrance'], 'recolour'),
  sharper: suggestion('sharper', 'Make it sharper', ['sharpen'], 'cleanUp'),
  shadows: suggestion('shadows', 'Lift the shadows', ['shadows-highlights'], 'relight'),
  clarity: suggestion('clarity', 'Add clarity', ['clarity'], 'cleanUp'),
  denoise: suggestion('denoise', 'Reduce noise', ['denoise'], 'cleanUp'),
  vignette: suggestion('vignette', 'vignette', ['vignette'], 'relight'),
});
type SuggestionId = keyof typeof ASK_NEXT_SUGGESTIONS;

/** What tends to follow each change, best first. A kind missing here (lift to layer, pixelate, invert) offers nothing. */
const NEXT_BY_KIND: Readonly<Partial<Record<OperationKind, readonly SuggestionId[]>>> = Object.freeze({
  temperature: ['contrast', 'vibrant', 'vignette'],
  exposure: ['contrast', 'warmer', 'vibrant'],
  'brightness-contrast': ['vibrant', 'warmer', 'sharper'],
  curves: ['vibrant', 'warmer', 'sharper'],
  'shadows-highlights': ['contrast', 'vibrant', 'sharper'],
  vibrance: ['contrast', 'warmer', 'sharper'],
  'color-range': ['contrast', 'brighter', 'sharper'],
  recolor: ['contrast', 'brighter', 'sharper'],
  'split-tone': ['contrast', 'brighter', 'vignette'],
  clarity: ['contrast', 'brighter', 'warmer'],
  sharpen: ['contrast', 'brighter', 'warmer'],
  denoise: ['sharper', 'brighter', 'contrast'],
  'gaussian-blur': ['brighter', 'warmer', 'vignette'],
  vignette: ['brighter', 'contrast', 'warmer'],
  'film-grain': ['contrast', 'vignette', 'brighter'],
  sepia: ['contrast', 'vignette', 'brighter'],
  glow: ['contrast', 'vignette', 'warmer'],
  crop: ['brighter', 'contrast', 'sharper'],
  straighten: ['brighter', 'contrast', 'sharper'],
  'frame-subject': ['brighter', 'contrast', 'sharper'],
  'color-fill': ['sharper', 'contrast', 'brighter'],
  'floor-shadow': ['sharper', 'contrast', 'brighter'],
  'mark-removal': ['brighter', 'sharper', 'contrast'],
});

export const ASK_NEXT_WORDS_LIMIT = ASK_SUGGESTION_LIMIT;

/**
 * Next steps after Keep or Discard, filtered against the photo's stack. An unkept draft gets no new-edit chips
 * (corrections live on the photo's refine row). A discarded turn with its own words offers Try Again and Edit Words;
 * otherwise after Keep or Discard the candidate steps pass through `filterAskSuggestions`.
 */
export function askNextWords({
  graph,
  kept,
  discardedWords = null,
  discarded = false,
  stack = null,
  limit = ASK_NEXT_WORDS_LIMIT,
}: Readonly<{
  graph: Pick<CreativeAssignmentGraphV1, 'operations'> | null;
  kept: boolean;
  discardedWords?: string | null;
  /** True after Discard when asking for filtered next-step suggestions rather than retry controls. */
  discarded?: boolean;
  /** Thread history (kept, draft, discarded, refused) used to drop repeated or turned-down steps. */
  stack?: AskSuggestionStack | null;
  limit?: number;
}>): readonly AskNextWord[] {
  if (!kept) {
    const words = discardedWords?.trim();
    if (words) {
      const retry: readonly AskNextWord[] = [
        { id: 'try-again', label: ASK_COPY.tryAgain, text: words, glyph: 'retry' },
        { id: 'edit-words', label: ASK_COPY.editWords, text: words, glyph: null },
      ];
      return retry.slice(0, Math.max(0, limit));
    }
    if (!discarded) return [];
  }
  if (!graph) return [];
  const present = new Set<OperationKind>(graph.operations.map(operation => operation.kind));
  const candidates: Suggestion[] = [];
  for (const kind of present) {
    for (const id of NEXT_BY_KIND[kind] ?? []) {
      const next = ASK_NEXT_SUGGESTIONS[id];
      if (candidates.some(entry => entry.id === id)) continue;
      candidates.push(next);
    }
  }
  const effectiveStack: AskSuggestionStack = kept
    ? { ...stack, keptKinds: [...present, ...(stack?.keptKinds ?? [])] }
    : { ...stack, discardedKinds: [...present, ...(stack?.discardedKinds ?? [])] };
  return filterAskSuggestions(candidates, effectiveStack, limit)
    .map(({ id, label, text, glyph }) => ({ id, label, text, glyph }));
}
