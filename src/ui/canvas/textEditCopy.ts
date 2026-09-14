import type { TextSpliceCommitStatus } from '@/state/editorStore';
import type { TextInputRejectionReason } from '@/lib/text/textInputSplice';

export function textInputRefusalMessage(reason: TextInputRejectionReason): string {
  if (reason === 'invalid-selection') return 'The text selection changed before the edit could be applied. The draft was restored.';
  if (reason === 'unsupported-input-type') return 'This text input is not supported here. The draft was restored.';
  return 'That text input could not be represented exactly. The draft was restored.';
}

export function textCommitRefusalMessage(status: Exclude<TextSpliceCommitStatus, 'committed' | 'unchanged'>): string {
  if (status === 'run-cap-exceeded' || status === 'paragraph-cap-exceeded') return 'This edit would exceed the text layer style limit. The draft is still open.';
  if (status === 'document-stale' || status === 'content-stale') return 'The text changed while you were editing. Review the draft and try again.';
  return 'The text edit could not be applied. The draft is still open.';
}

export function textEditUpdatedMessage(layerName: string): string {
  return 'Updated “' + layerName + '”.';
}

/**
 * Why a canvas press on a text layer opened nothing. The second sentence is the
 * one the Layers context menu already gives for the same refusal, so the canvas
 * and the panel name the same remedy.
 */
export function lockedTextLayerEditRefusalMessage(layerName: string): string {
  return '“' + layerName + '” is locked. Unlock the text layer first.';
}
