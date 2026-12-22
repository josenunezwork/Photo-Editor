import type { TextInputMutation, TextInputSelection } from './textInputSplice';
import { applyTextSplice, type TextSplice } from './textSplice';

import type { TextContent } from '@/model/Layer';

const MAX_DRAFT_HISTORY_FRAMES = 100;

export interface TextDraftFrame {
  readonly currentText: TextContent;
  readonly selection: TextInputSelection;
  /** Number of ordered session splices needed to recreate this exact frame. */
  readonly spliceCount: number;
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
}

export type TextDraftMutationResult =
  | { readonly ok: true; readonly session: TextDraftSession }
  | { readonly ok: false };

function boundedPast(past: readonly TextDraftFrame[], frame: TextDraftFrame): readonly TextDraftFrame[] {
  const next = [...past, frame];
  return next.length > MAX_DRAFT_HISTORY_FRAMES ? next.slice(next.length - MAX_DRAFT_HISTORY_FRAMES) : next;
}

export function createTextDraftSession(text: TextContent, selection: TextInputSelection): TextDraftSession {
  return {
    composition: null,
    current: { currentText: text, selection, spliceCount: 0 },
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

/** Applies one exact native mutation, retaining the complete styled result. */
export function applyTextDraftMutation(session: TextDraftSession, mutation: TextInputMutation): TextDraftMutationResult {
  const before = { ...session.current, selection: mutation.selectionBefore };
  const applied = applyTextSplice(before.currentText, mutation.splice);
  if (!applied.ok || applied.text.content !== mutation.afterValue) return { ok: false };

  const splices = [...session.splices.slice(0, before.spliceCount), mutation.splice];
  const current: TextDraftFrame = {
    currentText: applied.text,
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
  'x' | 'y' | 'boxWidth' | 'boxHeight' | 'overflow' | 'fontSize' | 'fontFamily' | 'bold' | 'fontWeight' | 'italic' | 'align' | 'lineHeight' | 'letterSpacing' | 'color'
>>;

/**
 * Retain layout and style edits locally so one Commit publishes content, geometry, and styling together.
 * `coalesce` folds the edit into the latest Undo step instead of adding one, so a continuous handle
 * drag stays a single step and cannot push typing out of the bounded history.
 */
export function updateTextDraftLayout(
  session: TextDraftSession,
  patch: TextDraftLayout,
  options?: { readonly coalesce?: boolean },
): TextDraftSession {
  if (session.composition) return session;
  const resolvedPatch: TextDraftLayout = {
    ...patch,
    ...(patch.bold !== undefined && patch.fontWeight === undefined ? { fontWeight: patch.bold ? 700 : 400 } : {}),
    ...(patch.fontWeight !== undefined && patch.bold === undefined ? { bold: patch.fontWeight >= 600 } : {}),
  };
  const currentText = session.current.currentText;
  const changed = (Object.keys(resolvedPatch) as Array<keyof TextDraftLayout>).some((key) => (
    !Object.is(currentText[key], resolvedPatch[key])
  ));
  if (!changed) return session;
  const coalesce = options?.coalesce === true && session.past.length > 0;
  return {
    ...session,
    current: { ...session.current, currentText: { ...currentText, ...resolvedPatch } },
    future: [],
    past: coalesce ? session.past : boundedPast(session.past, session.current),
  };
}
