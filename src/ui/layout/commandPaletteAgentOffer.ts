import { commandPaletteAgentOfferMatch } from '@/lib/command/commandPalette';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { ASK_WORKSPACE_DRAFT_CHAR_CAP } from '@/lib/shell/askWorkspaceDraft';

/** Ask accepts a draft before judging capability. Navigation never imports the planner. */
export function commandPaletteAskDraftGoal(candidate: string | null): string | null {
  const text = candidate?.trim();
  return text && text.length <= ASK_WORKSPACE_DRAFT_CHAR_CAP ? text : null;
}

/** Preserve the existing synthetic command ID and ranking; change only its recipient copy. */
export function commandPaletteAskDraftMatch(text: string, run: () => void, managesFocusOnClose = false) {
  const match = commandPaletteAgentOfferMatch(text, run, managesFocusOnClose);
  return { ...match, command: { ...match.command, title: ASK_ENTRY_COPY.offer, group: ASK_ENTRY_COPY.label } };
}
