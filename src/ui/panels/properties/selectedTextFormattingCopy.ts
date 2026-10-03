import type { TextRunStyleCommitStatus } from '@/state/editorStore';

export const SELECTED_TEXT_FORMAT_COPY = {
  launch: 'Format Selected Text…',
  title: 'Format Selected Text',
  description: 'Choose character formatting for the captured selection. Changes apply together in one History step.',
  hint: 'Select a word or phrase in the content field, then choose Format Selected Text.',
  unsettled: 'Finish the content edit before formatting. Composition and uncommitted or refused edits must be settled first.',
  unavailable: 'Select text in an unlocked, current text layer before formatting.',
  stale: 'The captured selection is no longer current. Close this review and select the text again.',
  loading: 'Loading text formatting…',
  loadFailed: 'Text formatting could not load. Close this review and open it again when the editor is available online.',
  cancel: 'Cancel',
  close: 'Close',
  defaultsTitle: 'Layer Defaults',
  defaultsHint: 'These controls set layer defaults and text-box layout. Selected-text overrides keep their own formatting.',
  selection: (layer: string, phrase: string) => `Selected text in “${layer}”: “${phrase}”`,
} as const;

export function selectedTextFormatOutcome(status: TextRunStyleCommitStatus): string {
  switch (status) {
    case 'committed': return 'Selected text formatting was added to History. Use Undo to restore the previous formatting.';
    case 'unchanged': return 'The selected text already has this formatting. No History step was added.';
    case 'publication-unconfirmed': return 'Formatting could not be confirmed. Inspect the text and History before making another edit.';
    case 'run-cap-exceeded': return 'This change would exceed the limit of 256 text style ranges. No formatting was applied.';
    case 'grapheme-unavailable': return 'This browser cannot safely identify complete characters for selected-text formatting. No formatting was applied.';
    case 'invalid-range': case 'non-grapheme-boundary': return 'Select complete characters in the content field before formatting.';
    case 'invalid-style': return 'Use values within the displayed formatting limits. No formatting was applied.';
    case 'invalid-runs': return 'The stored text ranges cannot be formatted safely. No formatting was applied.';
    case 'resource-unavailable': return 'Text rendering is unavailable. No formatting was applied.';
    case 'mutation-refused': return 'The editor refused this formatting change. Close the review before trying again.';
    default: return SELECTED_TEXT_FORMAT_COPY.stale;
  }
}
