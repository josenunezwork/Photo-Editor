import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { ASK_MORE_MOODS, ASK_STARTERS, type AskStarter } from './askCopy';
import { askStarterAvailableInArea } from './AskStartingPoints';

/** The most words the `/` list offers at once; more typing narrows it. */
export const ASK_QUICK_VERB_LIMIT = 6;

export const ASK_QUICK_VERBS_COPY = Object.freeze({
  list: 'Words Ask understands',
});

export type AskQuickVerbOptions = Readonly<{
  /** An area is marked: only words that work inside an area are offered. */
  area: boolean;
  /** The measured Enhance for the marked area, if any; null leaves Enhance out while an area is marked. */
  measuredEnhance: CreativeAssignmentGraphV1 | null;
}>;

const QUICK_VERB_TEXT = /^\/(\S*)$/u;

/**
 * The words Ask is sure to understand that match what follows a leading `/`. This is word completion for the box,
 * not a command language: nothing is parsed or run from the `/`, and null (no `/`, or nothing matches) leaves the
 * box exactly as it was, so Enter sends what was typed.
 */
export function askQuickVerbs(text: string, { area, measuredEnhance }: AskQuickVerbOptions): readonly AskStarter[] | null {
  const typed = QUICK_VERB_TEXT.exec(text);
  if (!typed) return null;
  const query = typed[1]!.toLocaleLowerCase();
  const matches: AskStarter[] = [];
  for (const starter of [...ASK_STARTERS, ...ASK_MORE_MOODS]) {
    if (area && !askStarterAvailableInArea(starter, measuredEnhance)) continue;
    if (!starter.label.toLocaleLowerCase().split(/\s+/u).some(word => word.startsWith(query))) continue;
    matches.push(starter);
    if (matches.length === ASK_QUICK_VERB_LIMIT) break;
  }
  return matches.length > 0 ? matches : null;
}
