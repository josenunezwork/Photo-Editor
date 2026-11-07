import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { CREATIVE_SESSION_COPY } from '@/ui/automation/agentRun/creative/creativeSessionCopy';

import { inlineTextEditorKeyHint, lockedTextDraftRetainedMessage, textCommitRefusalMessage, textEditUpdatedMessage, textInputRefusalMessage } from './textEditCopy';

describe('inline text editor key hint', () => {
  it('names a chord every keyboard can emit, not only a Mac one', () => {
    expect(inlineTextEditorKeyHint).toBe('Esc cancels · ⌘/Ctrl+Enter commits');
    // The handler is `Enter && (metaKey || ctrlKey)`, so Ctrl has always worked
    // and the strip never said so.
    expect(inlineTextEditorKeyHint).toContain('Ctrl');
    expect(inlineTextEditorKeyHint).not.toBe('Esc cancels · ⌘Enter commits');
  });

  it('spells the chord the way the shipped precedents already spell it', () => {
    expect(CREATIVE_SESSION_COPY.shortcut).toContain('⌘/Ctrl');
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
    expect(textCommitRefusalMessage('run-cap-exceeded')).toBe('This edit would exceed the text layer style limit. The draft is still open.');
    expect(textCommitRefusalMessage('content-stale')).toBe('The text changed while you were editing. Review the draft and try again.');
    expect(textCommitRefusalMessage('publication-unconfirmed')).toBe('The text edit could not be confirmed. The draft is still open.');
    expect(textEditUpdatedMessage('Title')).toBe('Updated “Title”.');
  });
});
