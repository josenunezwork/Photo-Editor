import type { DocumentTabTransitionOutcome } from '@/lib/document/documentTabTransitionOutcome';

export const DOCUMENT_TAB_RECOVERY_COPY = {
  label: 'Document tab recovery',
  retry: 'Try Again',
  retrying: 'Trying Again…',
  dismiss: 'Dismiss',
  busy: 'Wait for the current document operation to finish before trying again.',
  closeHint: 'Trying again asks for a new close decision if this document has unsaved changes.',
  uncertain: 'We couldn’t confirm this finished. Check the tab before you go on.',
  heading: (action: 'switch' | 'close', name: string, disposition: DocumentTabTransitionOutcome['disposition']) => (
    disposition === 'completed-with-cleanup'
      ? `${action === 'close' ? 'Closed' : 'Switched to'} “${name}”, but some cleanup didn’t finish`
      : disposition === 'unconfirmed'
        ? action === 'close' ? `Couldn’t confirm “${name}” closed` : `Couldn’t confirm the switch to “${name}”`
        : `Couldn’t ${action === 'close' ? 'close' : 'switch to'} “${name}”`
  ),
  reason: (outcome: DocumentTabTransitionOutcome): string => {
    if (outcome.reason) return outcome.reason.slice(0, 2048);
    if (outcome.disposition === 'completed-with-cleanup') return 'Done, but some temporary files couldn’t be cleared. Your photo is fine.';
    if (outcome.disposition === 'unconfirmed' && outcome.code !== 'quarantined') return DOCUMENT_TAB_RECOVERY_COPY.uncertain;
    switch (outcome.code) {
      case 'none': return 'Done.';
      case 'busy': return 'Another document operation is still in progress.';
      case 'edit': return 'Finish or cancel the active edit before changing document tabs.';
      case 'missing': return 'That document tab is no longer open.';
      case 'changed': return 'The photo changed. Check it, then try again.';
      case 'save': return 'Save and Close didn’t finish. Check the photo and its file, then try again.';
      case 'cleanup': return 'Done, but some temporary files couldn’t be cleared. Your photo is fine.';
      case 'quarantined': return 'This tab is paused to protect your work. Save a copy of your work, then reload the app.';
      case 'failure': return 'That didn’t work. Try again.';
    }
  },
} as const;
