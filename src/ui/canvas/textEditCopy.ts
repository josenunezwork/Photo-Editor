import type { TextSpliceCommitStatus } from '@/state/editorStore';
import type { TextInputRejectionReason } from '@/lib/text/textInputSplice';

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
  newTextDefaults: 'New text defaults',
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
} as const;

/**
 * What the inline editor's strip says about leaving it. The commit handler is
 * `Enter && (metaKey || ctrlKey)`, so Ctrl+Enter has always worked and the
 * strip named only the Mac half of it. The chord is spelled the way the
 * command palette footer and the Creative Partner composer already spell one,
 * rather than through a platform probe: the platform-aware formatter lives in
 * the on-demand automation chunk the editor must not pull in.
 */
export const inlineTextEditorKeyHint = 'Esc discards · ⌘/Ctrl+Enter keeps the text';

/**
 * Why a canvas press on a text layer opened nothing. The second sentence is the
 * one the Layers context menu already gives for the same refusal, so the canvas
 * and the panel name the same remedy.
 */
export function lockedTextLayerEditRefusalMessage(layerName: string): string {
  return '“' + layerName + '” is locked. Unlock the text layer first.';
}

export function lockedTextDraftRetainedMessage(layerName: string): string {
  return '“' + layerName + '” is locked. The draft is retained: unlock it, copy the draft if needed, then cancel and start a new text edit.';
}

export const inlineTextBoxCopy = {
  overflow: 'Text overflows this box.',
  fit: 'Fit box to text',
  resize: 'Resize text box',
  width: 'Text box width',
  height: 'Text box height',
};
