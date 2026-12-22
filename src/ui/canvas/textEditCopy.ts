import type { TextSpliceCommitStatus } from '@/state/editorStore';
import type { TextInputRejectionReason } from '@/lib/text/textInputSplice';
import { currentPlatformLabel, shortcutPlatform } from '@/lib/shell/shortcutLabels';

export function textInputRefusalMessage(reason: TextInputRejectionReason): string {
  if (reason === 'invalid-selection') return 'The text selection changed before the edit could be applied. The draft was restored.';
  if (reason === 'unsupported-input-type') return 'This text input is not supported here. The draft was restored.';
  return 'That text input could not be represented exactly. The draft was restored.';
}

export function textCommitRefusalMessage(status: Exclude<TextSpliceCommitStatus, 'committed' | 'unchanged'>): string {
  if (status === 'publication-unconfirmed') return 'The text edit could not be confirmed. The draft is still open.';
  if (status === 'run-cap-exceeded' || status === 'paragraph-cap-exceeded') return 'This text has too many different styles for one layer. Use fewer font or color changes, then try again. The draft is still open.';
  if (status === 'document-stale' || status === 'content-stale') return 'The text changed while you were editing. Review the draft and try again.';
  return 'The text edit could not be applied. The draft is still open.';
}

export function textEditUpdatedMessage(layerName: string): string {
  return 'Updated “' + layerName + '”.';
}

export const textPlacementCopy = {
  newTextDefaults: 'Placeholder text',
  placeOnCanvas: 'Place text on canvas',
  editOnCanvas: 'Edit text on canvas',
  editLayerOnCanvas: (layerName: string) => 'Edit text on canvas for ' + layerName,
  layerContent: 'Text layer content',
  boxInLayer: 'Text box in layer',
  boxX: 'Box X',
  boxY: 'Box Y',
  canvasPosition: 'Canvas position',
  finishCurrentEdit: 'Finish the current edit before opening another text edit.',
  finishCanvasDraft: 'Finish or cancel the text you’re editing on the canvas first.',
  unlockToStyle: 'Unlock the text layer to change its style.',
} as const;

/**
 * What the inline editor's strip says about leaving it. The commit handler is
 * `Enter && (metaKey || ctrlKey)`, so the strip names the platform's own chord:
 * the Mac glyph pair on a Mac, Ctrl+Enter elsewhere.
 */
export function inlineTextEditorKeyHintFor(platform = currentPlatformLabel()): string {
  return shortcutPlatform(platform) === 'mac' ? 'Esc cancels · ⌘↵ applies' : 'Esc cancels · Ctrl+Enter applies';
}

export const inlineTextEditorKeyHint = inlineTextEditorKeyHintFor();

/**
 * Why a canvas press on a text layer opened nothing. The second sentence is the
 * one the Layers context menu already gives for the same refusal, so the canvas
 * and the panel name the same remedy.
 */
export function lockedTextLayerEditRefusalMessage(layerName: string, lockedByGroup = false): string {
  return '“' + layerName + (lockedByGroup ? '” is in a locked group. Unlock the group first.' : '” is locked. Unlock the text layer first.');
}

export function hiddenTextLayerEditRefusalMessage(layerName: string): string {
  return '“' + layerName + '” is hidden. Show it first: check the eye and opacity of the layer and its groups in Layers.';
}

export function lockedTextDraftRetainedMessage(layerName: string, lockedByGroup = false): string {
  return '“' + layerName + (lockedByGroup ? '” is in a locked group. The draft is retained: unlock the group' : '” is locked. The draft is retained: unlock it') + ', copy the draft if needed, then cancel and start a new text edit.';
}

/** The strip under the text being edited; its buttons and its key hint use the same two verbs. */
export const inlineTextStripCopy = {
  label: 'Text edit',
  cancel: 'Cancel',
  apply: 'Apply',
};

export const inlineTextBoxCopy = {
  overflow: 'Text doesn’t fit',
  fit: 'Fit Box',
  resize: 'Resize text box',
  width: 'Text box width',
  height: 'Text box height',
};
