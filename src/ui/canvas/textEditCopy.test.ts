import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';


import {
  inlineTextBoxCopy,
  inlineTextEditorKeyHint,
  lockedTextDraftRetainedMessage,
  lockedTextLayerEditRefusalMessage,
  textCommitRefusalMessage,
  textEditUpdatedMessage,
  textInputRefusalMessage,
  textPlacementCopy,
} from './textEditCopy';

describe('inline text editor key hint', () => {
  it('names a chord every keyboard can emit, not only a Mac one', () => {
    expect(inlineTextEditorKeyHint).toBe('Esc discards · ⌘/Ctrl+Enter keeps the text');
    // The handler is `Enter && (metaKey || ctrlKey)`, so Ctrl has always worked
    // and the strip never said so.
    expect(inlineTextEditorKeyHint).toContain('Ctrl');
    expect(inlineTextEditorKeyHint).not.toBe('Esc cancels · ⌘Enter commits');
  });

  it('spells the cross-platform chord explicitly', () => {
    expect(inlineTextEditorKeyHint).toContain('⌘/Ctrl');
  });

  it('is what the editor strip actually renders, not a second copy of the sentence', () => {
    // CanvasView has no headless render harness, so the render site is pinned
    // on source: the strip must interpolate the constant, never retype it.
    const canvasView = readFileSync(fileURLToPath(new URL('./CanvasView.tsx', import.meta.url)), 'utf8');

    expect(canvasView).toContain('{inlineTextEditorKeyHint}');
    expect(canvasView).not.toContain('Esc cancels · ⌘Enter commits');
  });
});

describe('text edit copy', () => {
  it('names the retained draft and its honest restart path', () => {
    expect(lockedTextDraftRetainedMessage('Headline')).toBe('“Headline” is locked. The draft is retained: unlock it, copy the draft if needed, then cancel and start a new text edit.');
  });

  it('keeps distinct input, capacity, and stale refusal copy in one module', () => {
    expect(textInputRefusalMessage('unsupported-input-type')).toBe('This text input is not supported here. The draft was restored.');
    const styleCapMessage = 'This text has too many different styles for one layer. Use fewer font or color changes, then try again. The draft is still open.';
    expect(textCommitRefusalMessage('run-cap-exceeded')).toBe(styleCapMessage);
    expect(textCommitRefusalMessage('paragraph-cap-exceeded')).toBe(styleCapMessage);
    expect(textCommitRefusalMessage('content-stale')).toBe('The text changed while you were editing. Review the draft and try again.');
    expect(textCommitRefusalMessage('publication-unconfirmed')).toBe('The text edit could not be confirmed. The draft is still open.');
    expect(textPlacementCopy.finishCanvasDraft).toBe('Finish or cancel the text you’re editing on the canvas first.');
    expect(textEditUpdatedMessage('Title')).toBe('Updated “Title”.');
  });

  it('avoids developer jargon like "commit" across every exported string', () => {
    const exportedCopy: string[] = [
      inlineTextEditorKeyHint,
      ...Object.values(inlineTextBoxCopy),
      ...Object.values(textPlacementCopy).map((entry) => (typeof entry === 'function' ? entry('Headline') : entry)),
      textEditUpdatedMessage('Headline'),
      lockedTextLayerEditRefusalMessage('Headline'),
      lockedTextDraftRetainedMessage('Headline'),
      textInputRefusalMessage('invalid-selection'),
      textInputRefusalMessage('unsupported-input-type'),
      textInputRefusalMessage('unrepresentable-input'),
      textCommitRefusalMessage('publication-unconfirmed'),
      textCommitRefusalMessage('run-cap-exceeded'),
      textCommitRefusalMessage('paragraph-cap-exceeded'),
      textCommitRefusalMessage('document-stale'),
      textCommitRefusalMessage('content-stale'),
      textCommitRefusalMessage('target-unavailable'),
      textCommitRefusalMessage('invalid-range'),
      textCommitRefusalMessage('non-grapheme-boundary'),
      textCommitRefusalMessage('final-content-mismatch'),
    ];

    expect(exportedCopy.length).toBeGreaterThan(0);
    for (const copy of exportedCopy) {
      expect(copy).not.toMatch(/commit/i);
    }
  });
});
