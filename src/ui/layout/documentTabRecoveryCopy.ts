import type { DocumentTabTransitionOutcome } from '@/lib/document/documentTabTransitionOutcome';

export const DOCUMENT_TAB_RECOVERY_COPY = {
  label: 'Document tab recovery',
  retry: 'Try Again',
  retrying: 'Trying Again…',
  dismiss: 'Dismiss',
  busy: 'Wait for the current document operation to finish before trying again.',
  closeHint: 'Trying again asks for a new close decision if this document has unsaved changes.',
  uncertain: 'Completion could not be confirmed. Review the editor’s recovery guidance before continuing.',
  heading: (action: 'switch' | 'close', name: string, disposition: DocumentTabTransitionOutcome['disposition']) => (
    disposition === 'completed-with-cleanup'
      ? `${action === 'close' ? 'Closed' : 'Switched to'} “${name}” — cleanup needs attention`
      : disposition === 'unconfirmed'
        ? `${action === 'close' ? 'Close' : 'Switch'} needs review: “${name}”`
        : `Couldn’t ${action === 'close' ? 'close' : 'switch to'} “${name}”`
  ),
  reason: (outcome: DocumentTabTransitionOutcome): string => {
    if (outcome.reason) return outcome.reason.slice(0, 2048);
    if (outcome.disposition === 'completed-with-cleanup') return 'The document action finished, but cleanup needs attention.';
    if (outcome.disposition === 'unconfirmed' && outcome.code !== 'quarantined') return DOCUMENT_TAB_RECOVERY_COPY.uncertain;
    switch (outcome.code) {
      case 'none': return 'The document action finished.';
      case 'busy': return 'Another document operation is still in progress.';
      case 'edit': return 'Finish or cancel the active edit before changing document tabs.';
      case 'missing': return 'That document tab is no longer open.';
      case 'changed': return 'The document changed. Review it before trying again.';
      case 'save': return 'Save and Close did not finish. Review the document and its opened file before trying again.';
      case 'cleanup': return 'Cleanup needs attention. Review the editor before continuing.';
      case 'quarantined': return 'The editor is holding this transition for recovery. Follow its recovery guidance.';
      case 'failure': return 'The document action did not finish. Review the editor before trying again.';
    }
  },
} as const;
