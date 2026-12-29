import { firstTexts, storedRows, textRow } from '@/lib/platform/storedList';

/**
 * "Not Now" on a project's suggested look, remembered per project on this device the way the first-run hint is
 * remembered, so the page never re-runs the suggestion on every visit. Storage that is missing or throws reads as
 * dismissed: without memory the suggestion would start again on every visit.
 */
export const LOOK_PROPOSAL_STORAGE_KEY = 'gimpshop:lookProposalDismissed';
const dismissedIds = storedRows({ key: LOOK_PROPOSAL_STORAGE_KEY, row: textRow, tidy: firstTexts(Infinity) });

export function lookProposalDismissed(projectId: string): boolean {
  try { localStorage.getItem(LOOK_PROPOSAL_STORAGE_KEY); } catch { return true; }
  return dismissedIds.read().includes(projectId);
}

/** `dismissed` false brings the suggestion back for this project (the band's way back). */
export function setLookProposalDismissed(projectId: string, dismissed: boolean): void {
  dismissedIds.change(ids => dismissed ? [...ids, projectId] : ids.filter(id => id !== projectId));
}

export const subscribeLookProposalDismissals = dismissedIds.subscribe;
