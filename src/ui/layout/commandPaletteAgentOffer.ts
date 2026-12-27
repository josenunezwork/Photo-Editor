import {
  commandPaletteAgentOfferCandidateGoal,
  commandPaletteAgentOfferMatch,
  type PaletteCommandMatch,
} from '@/lib/command/commandPalette';
import { COMMAND_PALETTE_EFFECT_COPY } from '@/lib/command/commandPaletteCopy';
import type { CommandPaletteRequestProbe } from '@/lib/command/commandPaletteRequestProbe';
import { isQuickPhotoEditCommandId } from '@/lib/command/quickPhotoEditCatalog';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { ASK_WORKSPACE_DRAFT_CHAR_CAP } from '@/lib/shell/askWorkspaceDraft';

/**
 * Ask accepts a draft before judging capability. The palette's own navigation never imports the planner; the
 * MAGIC2 served-request verdict arrives through `commandPaletteRequestProbe.ts`, fetched with the Agent chunk.
 */
export function commandPaletteAskDraftGoal(candidate: string | null): string | null {
  const text = candidate?.trim();
  return text && text.length <= ASK_WORKSPACE_DRAFT_CHAR_CAP ? text : null;
}

/** Preserve the existing synthetic command ID and ranking; change only its recipient copy. */
export function commandPaletteAskDraftMatch(text: string, run: () => void, managesFocusOnClose = false) {
  const match = commandPaletteAgentOfferMatch(text, run, managesFocusOnClose);
  return { ...match, command: { ...match.command, title: ASK_ENTRY_COPY.offer, group: ASK_ENTRY_COPY.label } };
}

/**
 * MAGIC2 P1: the same synthetic row for words the on-device planner serves. Its title is the planner's own reply
 * line ("Warmer, +48%"), and choosing it sends the words to Ask instead of leaving them in Ask's box.
 */
export function commandPaletteAskRequestMatch(reply: string, run: () => void, managesFocusOnClose = false) {
  const match = commandPaletteAgentOfferMatch(reply, run, managesFocusOnClose);
  return { ...match, command: { ...match.command, title: reply, group: COMMAND_PALETTE_EFFECT_COPY.servedGroup } };
}

export type CommandPaletteAskOffer =
  | Readonly<{ goal: string; served: false }>
  | Readonly<{ goal: string; served: true; reply: string }>;

/**
 * Which Ask row, if any, the query earns. The old rule stands for every query it already admitted (two or more
 * words, the best result not an exact or prefix title). A served request is also offered when it is one word
 * ("brighter") — but only when no command title matches it, so "blur" and "sharpen" stay ordinary searches.
 * A request the device cannot serve keeps today's "Continue in Ask" row: the person chooses in Ask.
 */
export function commandPaletteAskOffer(
  query: string,
  matches: readonly PaletteCommandMatch[],
  probe: CommandPaletteRequestProbe | null,
): CommandPaletteAskOffer | null {
  const text = query.trim();
  if (text.length === 0) return null;
  const verdict = probe ? probe(text) : null;
  const served = verdict?.served === true && verdict.text === text ? verdict : null;
  if (served && matches[0] && isQuickPhotoEditCommandId(matches[0].command.id)) return null;
  const titleMatched = matches.some((match) => match.ranges.length > 0);
  const goal = commandPaletteAskDraftGoal(
    commandPaletteAgentOfferCandidateGoal(text, matches) ?? (served && !titleMatched ? text : null),
  );
  if (goal === null) return null;
  return served ? { goal, served: true, reply: served.reply } : { goal, served: false };
}

/**
 * Where the Ask row sits among `matches` (an index into them; `matches.length` means after the last).
 * A served request is the first result, unless the best command names the words itself (a title hit, a
 * shortcut, or an alias carrying the whole phrase): then it follows that command, and every further one the
 * whole phrase leads to ("brighter": Brightness-Contrast, Exposure, Levels, Curves, then Ask).
 * Everything else, and any list long enough to page, keeps the row last, as before.
 */
export function commandPaletteAskOfferIndex(
  offer: CommandPaletteAskOffer,
  matches: readonly PaletteCommandMatch[],
  pageSize: number,
): number {
  if (!offer.served || matches.length + 1 > pageSize) return matches.length;
  const top = matches[0];
  if (!top) return 0;
  const citesGoal = (match: PaletteCommandMatch) => match.matchHint?.kind === 'keyword' && match.matchHint.label.toLowerCase() === offer.goal.toLowerCase();
  if (top.ranges.length === 0 && top.matchHint?.kind !== 'shortcut' && !citesGoal(top)) return 0;
  // Class 0 is a phrase kept for the command; a loose keyword hit below it does not push Ask further down.
  const next = matches.findIndex((match, index) => index > 0 && !(match.matchClass === 0 && citesGoal(match)));
  return next < 0 ? matches.length : next;
}
