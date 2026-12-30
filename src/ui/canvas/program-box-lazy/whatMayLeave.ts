/**
 * What one press of Send lets out of this Mac, fixed in the press: these files, or this photo as the card showed it, its small
 * picture, and what the person answered about it. Whatever is asked later is answered from here and never from what is open by
 * then: a person turns to another photo while a program works, and nothing of that one was on the card.
 */
import type { ProgramBoxGiven } from '@/lib/automation/programBox/programBox';
import type { ProgramTask } from '@/lib/automation/program/programTask';
import { WriterError, type AskWriter } from '@/lib/automation/program/writeProgram';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';

/** The open photo, small, and how wide it really is. */
export interface OpenSample { readonly picture: ProgramBoxGiven; readonly width: number }

/** What a question, an answer or a result is about: the chosen files, or the open photo by its number. */
export type Subject = readonly File[] | string | null;
export const subjectOf = (files: readonly File[] | null, document: Document | null): Subject => files ?? document?.id ?? null;

type Answers = NonNullable<ProgramTask['answers']>;
/** What the person answered, and about what: “the left one” says nothing about the next photo. */
export interface AnswersAbout { readonly subject: Subject; readonly all: Answers }
export const NO_ANSWERS: AnswersAbout = { subject: null, all: [] };
export const answersAbout = ({ all, subject }: AnswersAbout, now: Subject): Answers => (subject === now ? all : []);

/** Throws `changed` once the photo is another one, or is not as it was on the card. Files are held by themselves: whoever writes over one takes it away, and it cannot be read any more. */
export function checkStillOpen(document: Document | null): void {
  if (useEditorStore.getState().document !== document) throw new WriterError('changed');
}

/** It lies open in its own tab, just as it was, while another photo is in front. */
const isAside = (document: Document): boolean => useDocumentTabsStore.getState().tabs.some(({ session }) => session?.document === document);
/** For a job that holds all it needs of its photo: throws `changed` once that photo is closed or is not as it was, and not because another one is in front. */
export function checkStillThere(document: Document): void {
  if (useEditorStore.getState().document !== document && !isAside(document)) throw new WriterError('changed');
}
/** While tabs change places, a photo is in none of them for a moment. */
const SETTLES_MS = 400;
/** Waits until this very photo is in front, to read from it or to lay something on it. `onWait` once, when another one is there. Throws like `checkStillThere`, and `cancelled` when stopped. */
export async function untilInFront(document: Document, signal: AbortSignal, onWait: () => void): Promise<void> {
  const isInFront = (): boolean => useEditorStore.getState().document === document;
  if (isInFront()) return;
  let isTold = false, goneSince: number | null = null;
  for (;;) {
    if (signal.aborted) throw new WriterError('cancelled');
    if (isInFront() && !useDocumentTabsStore.getState().transitioning) return;
    if (isInFront() || isAside(document)) { goneSince = null; if (!isTold) { isTold = true; onWait(); } } else if (Date.now() - (goneSince ??= Date.now()) >= SETTLES_MS) throw new WriterError('changed');
    await new Promise<void>((resolve) => {
      const stops = [useEditorStore.subscribe(() => { end(); }), useDocumentTabsStore.subscribe(() => { end(); })], timer = setTimeout(() => { end(); }, goneSince === null ? 2000 : 100);
      function end(): void { clearTimeout(timer); for (const stop of stops) stop(); signal.removeEventListener('abort', end); resolve(); }
      signal.addEventListener('abort', end, { once: true });
    });
  }
}

export interface WhatMayLeave { readonly open: OpenSample | null; /** Every question to the model goes through here. */ readonly ask: AskWriter }
/** Call it in the press. `document` is null when files were chosen; `open` is the sample the card was made from. `check`: what has to be true of the photo at each question. */
export function fixWhatMayLeave(document: Document | null, open: OpenSample | null, sendsPictures: boolean, ask: AskWriter, check: (document: Document) => void = checkStillOpen): WhatMayLeave {
  return {
    open: document ? open : null,
    ask: async (prompt, pictures, signal, who) => {
      if (document) check(document);
      return ask(prompt, sendsPictures ? pictures : [], signal, who);
    },
  };
}
