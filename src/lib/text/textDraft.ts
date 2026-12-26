import { formatEachTextRun, formatTextRuns, TEXT_FORMAT_FIELDS, wholeTextStyle, type TextFormatPatch, type TextFormatRange, type TextRunFormatFailure } from './textRunFormatting';
import { keepTextLinesInPlace } from './textLinePlace';
import type { TextInputMutation, TextInputSelection } from './textInputSplice';
import { applyTextSplice, type TextSplice } from './textSplice';

import { isTextBendActive, parseTextBend, sameTextBend, type ResolvedRunStyle, type TextContent } from '@/model/Layer';

import type { ReadableText } from './readableText';
import { textAboveFoot, textBoxGrownToWords, textWithinEdges, textWrappedAtEdge, type TextEdges, type TextMovedByEdges } from './textBoxGrowth';
import { textKeptInPlace, withQuietLines } from './textStyleOnPhoto';
import type { TextStylePreset } from './textStylePresets';

const MAX_DRAFT_HISTORY_FRAMES = 100;
/** What a style's quiet lines set for themselves. */
const QUIET_FIELDS = ['bold', 'fontSize', 'fontWeight', 'letterSpacing'] as const;

export interface TextDraftFrame {
  readonly currentText: TextContent;
  readonly selection: TextInputSelection;
  /** Number of ordered session splices needed to recreate this exact frame. */
  readonly spliceCount: number;
  /** The shadow that keeps the words readable. */
  readonly readable?: ReadableText | null;
  /** The style chosen during this edit, while it still shapes lines to come: a headline's second line is typed quiet. */
  readonly style?: TextStylePreset;
  /** Words the photo's edges moved, until somebody places or boxes them. */
  readonly moved?: TextMovedByEdges;
}

interface TextDraftCompositionCheckpoint {
  readonly current: TextDraftFrame;
  readonly future: readonly TextDraftFrame[];
  readonly past: readonly TextDraftFrame[];
  readonly splices: readonly TextSplice[];
}

/**
 * Ephemeral rich-text editing state.  It deliberately holds complete styled
 * values rather than strings: a DOM history intent must restore the sidecars
 * which an inverse text splice cannot infer.
 */
export interface TextDraftSession {
  readonly composition: TextDraftCompositionCheckpoint | null;
  readonly current: TextDraftFrame;
  readonly future: readonly TextDraftFrame[];
  readonly past: readonly TextDraftFrame[];
  readonly splices: readonly TextSplice[];
  /** How far words begun at a point may reach on the photo; a line that would pass it wraps there. */
  readonly edges?: TextEdges;
}

export type TextDraftMutationResult =
  | { readonly ok: true; readonly session: TextDraftSession }
  | { readonly ok: false };

function boundedPast(past: readonly TextDraftFrame[], frame: TextDraftFrame): readonly TextDraftFrame[] {
  const next = [...past, frame];
  return next.length > MAX_DRAFT_HISTORY_FRAMES ? next.slice(next.length - MAX_DRAFT_HISTORY_FRAMES) : next;
}

export function createTextDraftSession(text: TextContent, selection: TextInputSelection, readable: ReadableText | null = null, style?: TextStylePreset): TextDraftSession {
  return {
    composition: null,
    current: { currentText: text, readable, selection, spliceCount: 0, style },
    future: [],
    past: [],
    splices: [],
  };
}

/** Records a caret-only movement before it is captured by a history frame. */
export function setTextDraftSelection(session: TextDraftSession, selection: TextInputSelection): TextDraftSession {
  if (
    session.current.selection.start === selection.start
    && session.current.selection.end === selection.end
    && session.current.selection.direction === selection.direction
  ) return session;
  return { ...session, current: { ...session.current, selection } };
}

/** Applies one exact native mutation, retaining the complete styled result. A box the words outgrow gets taller, down to `roomBelow`. */
export function applyTextDraftMutation(session: TextDraftSession, mutation: TextInputMutation, roomBelow = 0): TextDraftMutationResult {
  const before = { ...session.current, selection: mutation.selectionBefore };
  const applied = applyTextSplice(before.currentText, mutation.splice);
  if (!applied.ok || applied.text.content !== mutation.afterValue) return { ok: false };

  const splices = [...session.splices.slice(0, before.spliceCount), mutation.splice];
  const styled = before.style ? withQuietLines(applied.text, before.style) : applied.text;
  const typed = textWithinEdges(styled, session.edges, before.moved, (wrapped) => keepTextLinesInPlace(before.currentText, wrapped));
  const current: TextDraftFrame = {
    ...before,
    currentText: textBoxGrownToWords(before.currentText, typed.text, roomBelow),
    moved: typed.moved,
    selection: mutation.selectionAfter,
    spliceCount: splices.length,
  };
  if (session.composition) {
    return {
      ok: true,
      session: { ...session, current, splices },
    };
  }
  return {
    ok: true,
    session: {
      composition: null,
      current,
      future: [],
      past: boundedPast(session.past, before),
      edges: session.edges,
      splices,
    },
  };
}

export function beginTextDraftComposition(session: TextDraftSession): TextDraftSession {
  if (session.composition) return session;
  return {
    ...session,
    composition: {
      current: session.current,
      future: session.future,
      past: session.past,
      splices: session.splices,
    },
  };
}

/** Finalizes one IME sequence as a single draft-history step. */
export function finishTextDraftComposition(session: TextDraftSession): TextDraftSession {
  const checkpoint = session.composition;
  if (!checkpoint) return session;
  if (session.current.currentText.content === checkpoint.current.currentText.content) {
    return {
      composition: null,
      current: checkpoint.current,
      edges: session.edges,
      future: checkpoint.future,
      past: checkpoint.past,
      splices: checkpoint.splices,
    };
  }
  return {
    composition: null,
    current: session.current,
    future: [],
    past: boundedPast(checkpoint.past, checkpoint.current),
    edges: session.edges,
    splices: session.splices,
  };
}

export function undoTextDraft(session: TextDraftSession): TextDraftSession {
  if (session.composition || session.past.length === 0) return session;
  const current = session.past[session.past.length - 1]!;
  return {
    ...session,
    current,
    future: [session.current, ...session.future],
    past: session.past.slice(0, -1),
  };
}

export function redoTextDraft(session: TextDraftSession): TextDraftSession {
  if (session.composition || session.future.length === 0) return session;
  const [current, ...future] = session.future;
  return {
    ...session,
    current: current!,
    future,
    past: boundedPast(session.past, session.current),
  };
}

export type TextDraftLayout = Partial<Pick<
  TextContent,
  'bend' | 'caps' | 'x' | 'y' | 'boxWidth' | 'boxHeight' | 'overflow' | 'fontSize' | 'fontFamily' | 'bold' | 'fontWeight' | 'italic' | 'align' | 'lineHeight' | 'letterSpacing' | 'color'
>>;

/** The same words in another size and place, letters with a size of their own included. `coalesce` as in `updateTextDraftLayout`. */
export function resizeTextDraft(session: TextDraftSession, text: TextContent, coalesce: boolean): TextDraftSession {
  const { currentText } = session.current;
  if (session.composition || text === currentText || text.content !== currentText.content) return session;
  return {
    ...session,
    current: { ...session.current, currentText: text, moved: undefined },
    future: [],
    past: coalesce && session.past.length > 0 ? session.past : boundedPast(session.past, session.current),
  };
}

/** Puts a style or a shadow on the draft as one Undo step. */
export function dressTextDraft(session: TextDraftSession, worn: Pick<TextDraftFrame, 'currentText' | 'readable' | 'style'>, coalesce = false): TextDraftSession {
  if (session.composition) return session;
  const { currentText, moved } = session.current, stays = worn.currentText.x === currentText.x && worn.currentText.boxWidth === currentText.boxWidth;
  return {
    ...session,
    current: { ...session.current, moved: stays ? moved : undefined, ...worn },
    future: [],
    past: coalesce && session.past.length > 0 ? session.past : boundedPast(session.past, session.current),
  };
}

function styledDraftText(
  text: TextContent, patch: TextDraftLayout, range: TextFormatRange | null, each?: (style: ResolvedRunStyle) => TextFormatPatch,
): { readonly ok: true; readonly text: TextContent } | { readonly ok: false; readonly reason: TextRunFormatFailure } {
  if (each) {
    const stepped = formatEachTextRun(text, range, each);
    return stepped.ok ? { ok: true, text: keepTextLinesInPlace(text, stepped.text) } : stepped;
  }
  if (!range) return { ok: true, text: keepTextLinesInPlace(text, { ...text, ...wholeTextStyle(text, patch) }) };
  const isCharacterStyle = (key: string) => (TEXT_FORMAT_FIELDS as readonly string[]).includes(key);
  const entries = Object.entries(patch);
  const style = Object.fromEntries(entries.filter(([key, value]) => isCharacterStyle(key) && value !== undefined)) as TextFormatPatch;
  const layout = Object.fromEntries(entries.filter(([key]) => !isCharacterStyle(key))) as TextDraftLayout;
  const formatted = Object.keys(style).length ? formatTextRuns(text, range, { kind: 'patch', style }) : { ok: true as const, text };
  return formatted.ok ? { ok: true, text: keepTextLinesInPlace(text, { ...formatted.text, ...layout }) } : formatted;
}

/**
 * Retain layout and style edits locally so one Commit publishes content, geometry, and styling together.
 * `coalesce` folds the edit into the latest Undo step instead of adding one, so a continuous handle
 * drag stays a single step and cannot push typing out of the bounded history.
 * With a `range` the character styles land on those letters only; box, alignment and line height are always the whole text's.
 * `each` makes every letter's style from its own instead, and `patch` then says what the layer's own style becomes.
 */
export function updateTextDraftLayout(
  session: TextDraftSession,
  patch: TextDraftLayout,
  options?: { readonly coalesce?: boolean; readonly each?: (style: ResolvedRunStyle) => TextFormatPatch; readonly range?: TextFormatRange | null; readonly roomBelow?: number; readonly onRefused?: (reason: TextRunFormatFailure) => void },
): TextDraftSession {
  if (session.composition) return session;
  const resolvedPatch: TextDraftLayout = {
    ...patch,
    ...(patch.bold !== undefined && patch.fontWeight === undefined ? { fontWeight: patch.bold ? 700 : 400 } : {}),
    ...(patch.fontWeight !== undefined && patch.bold === undefined ? { bold: patch.fontWeight >= 600 } : {}),
  };
  const currentText = session.current.currentText;
  if (Object.prototype.hasOwnProperty.call(patch, 'bend')) {
    const parsed = parseTextBend(patch.bend);
    resolvedPatch.bend = !isTextBendActive(parsed) ? undefined
      : sameTextBend(parsed, currentText.bend) ? currentText.bend : parsed;
  }
  const styled = styledDraftText(currentText, resolvedPatch, options?.range ?? null, options?.each);
  if (!styled.ok) { options?.onRefused?.(styled.reason); return session; }
  const { style } = session.current;
  const range = options?.range ?? null;
  const dressed = !range && style ? withQuietLines(styled.text, style) : styled.text;
  // Placed, boxed, bent or aligned by hand, words no longer go back to where they were begun.
  const placed = (['align', 'bend', 'boxHeight', 'boxWidth', 'overflow', 'x', 'y'] as const).some((key) => key in patch);
  const within = placed ? null : textWithinEdges(dressed, session.edges, session.current.moved);
  const aligned = within?.text ?? (patch.x === undefined ? textWrappedAtEdge(textKeptInPlace(currentText, dressed), 'boxWidth' in patch ? undefined : session.edges) : dressed);
  const nextText = patch.boxHeight === undefined && patch.boxWidth === undefined
    ? textBoxGrownToWords(currentText, within || patch.y !== undefined ? aligned : textAboveFoot(aligned, session.edges), options?.roomBelow ?? 0) : aligned;
  const changed = (Object.keys(nextText) as Array<keyof TextContent>).some((key) => !Object.is(currentText[key], nextText[key]));
  if (!changed) return session;
  const coalesce = options?.coalesce === true && session.past.length > 0;
  return {
    ...session,
    // Letters sized by hand keep their size: the style no longer shapes the lines typed after them.
    current: { ...session.current, currentText: nextText, moved: within?.moved, ...(range && QUIET_FIELDS.some((field) => patch[field] !== undefined) ? { style: undefined } : {}) },
    future: [],
    past: coalesce ? session.past : boundedPast(session.past, session.current),
  };
}
