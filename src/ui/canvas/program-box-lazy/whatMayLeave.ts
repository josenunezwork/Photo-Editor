/**
 * What one press of Send lets out of this Mac, fixed in the press: these files, or this photo as the card showed it, its small
 * picture, and what the person answered about it. Whatever is asked later is answered from here and never from what is open by
 * then: a person turns to another photo while a program works, and nothing of that one was on the card.
 */
import type { ProgramBoxGiven } from '@/lib/automation/programBox/programBox';
import type { ProgramTask } from '@/lib/automation/program/programTask';
import { WriterError, type AskWriter } from '@/lib/automation/program/writeProgram';
import type { Document } from '@/model/Document';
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

export interface WhatMayLeave { readonly open: OpenSample | null; /** Every question to the model goes through here. */ readonly ask: AskWriter }
/** Call it in the press. `document` is null when files were chosen; `open` is the sample the card was made from. */
export function fixWhatMayLeave(document: Document | null, open: OpenSample | null, sendsPictures: boolean, ask: AskWriter): WhatMayLeave {
  return {
    open: document ? open : null,
    ask: async (prompt, pictures, signal) => {
      if (document) checkStillOpen(document);
      return ask(prompt, sendsPictures ? pictures : [], signal);
    },
  };
}
