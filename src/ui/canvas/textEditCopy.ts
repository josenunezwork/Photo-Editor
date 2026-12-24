import type { TextSpliceCommitStatus } from '@/state/editorStore';
import type { TextRunFormatFailure } from '@/lib/text/textRunFormatting';
import type { TextInputRejectionReason } from '@/lib/text/textInputSplice';
import { currentPlatformLabel, shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';

export function textInputRefusalMessage(reason: TextInputRejectionReason): string {
  if (reason === 'invalid-selection') return 'The text selection changed first, so that edit was not applied. Your draft was restored.';
  if (reason === 'unsupported-input-type') return 'That kind of text entry doesn’t work here. Your draft was restored.';
  return 'That text could not be entered exactly as typed. Your draft was restored.';
}

/** The editor closes here, so this must not say the draft is still open. */
export const textDraftClosedMessage = 'The text you were editing is no longer open, so your draft was closed without being applied.';

/** The words go on as new text, so nothing typed is lost. */
export const textLayerGoneMessage = 'The layer you were editing is gone. Your words are still open here as new text.';

export function textCommitRefusalMessage(status: Exclude<TextSpliceCommitStatus, 'committed' | 'unchanged'>): string {
  if (status === 'publication-unconfirmed') return 'Could not confirm the text edit. Your draft is still open. Check the photo and History before trying again.';
  if (status === 'run-cap-exceeded' || status === 'paragraph-cap-exceeded') return 'This text has too many different styles for one layer. Use fewer font or color changes, then try again. The draft is still open.';
  if (status === 'document-stale' || status === 'content-stale') return 'The text changed while you were editing. Review the draft and try again.';
  return 'The text edit could not be applied. Your draft is still open. Try again.';
}

/** Why styling the selected letters changed nothing. */
export function textStyleRefusalMessage(reason: TextRunFormatFailure): string {
  return reason === 'run-cap-exceeded'
    ? 'This text has too many different styles. Nothing was changed.'
    : 'Those letters could not be styled. Nothing was changed.';
}

export const textPlacementCopy = {
  newTextDefaults: 'Placeholder text',
  placeOnCanvas: 'Place text on canvas',
  editOnCanvas: 'Edit Text on Canvas',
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

/** Leaving by the keyboard always keeps the words; only the strip's Cancel drops them. */
export function inlineTextEditorKeyHintFor(platform = currentPlatformLabel()): string {
  return 'Esc or ' + shortcutGlyphLabel('Cmd+Enter', platform) + ' keeps the text';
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

/** The same refusal for a Move press on anything locked. */
export function lockedLayerMoveRefusalMessage(layer: { readonly name: string; readonly locked: boolean; readonly text?: unknown }): string {
  return layer.text || !layer.locked
    ? lockedTextLayerEditRefusalMessage(layer.name, !layer.locked)
    : '“' + layer.name + '” is locked. Unlock the layer first.';
}

export function hiddenTextLayerEditRefusalMessage(layerName: string): string {
  return '“' + layerName + '” is hidden. Show it first: check the eye and opacity of the layer and its groups in Layers.';
}

export function lockedTextDraftRetainedMessage(layerName: string, lockedByGroup = false): string {
  return '“' + layerName + (lockedByGroup ? '” is in a locked group. The draft is retained: unlock the group' : '” is locked. The draft is retained: unlock it') + ', copy the draft if needed, then cancel and start a new text edit.';
}

/** An unfinished Pen path that could not follow a change of the photo's size. */
export const penPathLeftBehindMessage = 'The photo changed size, so the unfinished path was removed. Draw it again.';

/** The strip under the text being edited. */
export const inlineTextStripCopy = {
  label: 'Text edit',
  cancel: 'Cancel',
  apply: 'Apply',
};

/** What the end of a canvas text edit says, and the one step it offers. */
export const inlineTextExitCopy = {
  cancelled: 'Text edit canceled.',
  bringBack: 'Bring Back',
  cannotBringBack: 'That text edit can’t come back: the photo or its text changed since.',
  emptied: (layerName: string) => '“' + layerName + '” is empty, so nothing shows on the photo.',
  deleteLayer: 'Delete Layer',
} as const;

export const inlineTextBoxCopy = {
  overflow: 'Text doesn’t fit',
  fit: 'Fit Box',
  resize: 'Resize text box',
  width: 'Text box width',
  height: 'Text box height',
  scale: 'Resize text',
  top: 'Resize from the top',
  left: 'Resize from the left',
  bottom: 'Resize from the bottom',
  topLeft: 'Resize from the top left',
  topRight: 'Resize from the top right',
  bottomLeft: 'Resize from the bottom left',
};
