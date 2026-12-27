import type { VagueReading } from '@/lib/automation/agent/creativePartner/vagueAskReading';
import type { AskNextWord } from './askNextWordsChoice';

/** What Ask saw where a vague request changed nothing: too little white, a lean, or nothing it can fix. */
export type AskVagueSeen = 'dim' | 'leans' | 'settled';
/** `answer`: what was measured, said to somebody who asked why the photo looks as it does; its one reading mends that. */
type VagueAnswer = Readonly<{ readings: readonly (VagueReading | AskNextWord)[]; seen: AskVagueSeen | null; answer?: string }>;
type NotedAnswer = VagueAnswer & Readonly<{ documentId: string; revision: number; text: string }>;

const NOTHING_NOTED: VagueAnswer = Object.freeze({ readings: Object.freeze([]), seen: null });

/**
 * What else the newest vague request may have meant and what Ask saw, measured by the photo's host as it read the words.
 * In memory, for one request on one photo. The host notes it before the answer settles, so the panel finds it when it
 * draws the answer and nothing has to listen for a change.
 */
let noted = null as NotedAnswer | null;

export function noteAskVagueReadings(next: NotedAnswer | null): void {
  noted = next;
}

/**
 * The note for these words on this photo; nothing for any other request. An edit takes the readings away, because they
 * were measured before it. What Ask saw stays: it is the answer already given, and must not turn into another one.
 */
export function peekAskVagueReadings(document: Readonly<{ id: string; revision: number }> | null | undefined, text: string): VagueAnswer {
  if (!noted || noted.documentId !== document?.id || noted.text.trim() !== text.trim()) return NOTHING_NOTED;
  return noted.revision === document.revision ? noted : { ...NOTHING_NOTED, seen: noted.seen, ...(noted.answer === undefined ? {} : { answer: noted.answer }) };
}
