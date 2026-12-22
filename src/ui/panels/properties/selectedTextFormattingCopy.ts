import type { TextRunStyleCommitStatus } from '@/state/editorStore';

export const SELECTED_TEXT_FORMAT_COPY = {
  launch: 'Format Selected Text…',
  title: 'Format Selected Text',
  description: 'Format the selected text. All changes apply in one Undo step.',
  hint: 'Select a word or phrase in the content field first. Its formatting overrides the layer defaults below.',
  unsettled: 'Finish typing in the text before formatting it.',
  unavailable: 'Select text in an unlocked, current text layer before formatting.',
  stale: 'The selected text changed. Close this and select the text again.',
  loading: 'Loading text formatting…',
  loadFailed: 'Could not open text formatting. Close this and try again when you are online.',
  cancel: 'Cancel',
  close: 'Close',
  defaultsTitle: 'Layer Defaults',
  selectedTitle: 'Selected Text',
  wholeTitle: 'Whole Text',
  phrase: (phrase: string) => `“${phrase}”`,
  styleWhole: 'Style Whole Text',
  wholeTextOnly: (action: string) => `${action} (whole text)`,
  selection: (layer: string, phrase: string) => `Selected text in “${layer}”: “${phrase}”`,
} as const;

export function selectedTextFormatOutcome(status: TextRunStyleCommitStatus): string {
  switch (status) {
    case 'committed': return 'Formatting applied. You can undo it.';
    case 'unchanged': return 'The selected text already has this formatting.';
    case 'publication-unconfirmed': return 'Could not confirm the formatting. Check the text and History before trying again.';
    case 'run-cap-exceeded': return 'This text would have more than 256 differently formatted parts. Nothing was changed.';
    case 'grapheme-unavailable': return 'This browser cannot tell where each character ends, so nothing was changed.';
    case 'invalid-range': case 'non-grapheme-boundary': return 'Select complete characters in the content field before formatting.';
    case 'invalid-style': return 'Use values within the limits shown. Nothing was changed.';
    case 'invalid-runs': return 'This text’s formatting could not be read. Nothing was changed.';
    case 'resource-unavailable': return 'Text drawing is unavailable. Nothing was changed.';
    case 'mutation-refused': return 'The formatting was not changed. Close this before trying again.';
    default: return SELECTED_TEXT_FORMAT_COPY.stale;
  }
}
