// @vitest-environment jsdom
// The line under a sent request: only what really went with it, never what was merely attached or marked at Send.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectConversationWords } from './host/askProjectConversations';
import { readAskPhotoConversation, writeAskPhotoConversation } from '@/lib/library/askPhotoConversations';
import { noteAskAreaBrushUse } from './area/askAreaBrushObject';
import { ASK_REFERENCE_UNUSED_AFTER_MS, clearAskReference, handoffAskReferenceOnSubmit, resetAskReferenceAttachmentState, stageAskReference, takeAskReference } from './askReferenceAttachmentState';
import { claimAskTurnInputs, noteAskTurnRun, resetAskTurnInputsForTests, useAskTurnInputsLine } from './askTurnInputs';

const DOC = 'doc-1', WORDS = 'Put our logo here';
const stage = (name = 'logo.png') => stageAskReference(DOC, { file: new File(['x'], name, { type: 'image/png' }), name, width: 4, height: 4 });
function Line({ inputsKey }: { inputsKey: number | undefined }) { return <p>{useAskTurnInputsLine(inputsKey)}</p>; }
const shown = (key: number | undefined) => { const { container } = render(<Line inputsKey={key} />); return () => container.textContent; };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); resetAskReferenceAttachmentState(); resetAskTurnInputsForTests(); vi.useRealTimers(); localStorage.clear(); });

describe('what a sent request carried', () => {
  it('names the image only once the engine takes it', () => {
    stage();
    handoffAskReferenceOnSubmit(DOC, WORDS);
    const line = shown(claimAskTurnInputs(DOC, WORDS, false));
    expect(line()).toBe('');
    act(() => { takeAskReference(DOC, WORDS); });
    expect(line()).toBe('Image: logo.png');
  });

  it('says "not sent" for an image nobody took, and takes it back if the engine takes it later', () => {
    stage();
    handoffAskReferenceOnSubmit(DOC, WORDS);
    const line = shown(claimAskTurnInputs(DOC, WORDS, false));
    act(() => { vi.advanceTimersByTime(ASK_REFERENCE_UNUSED_AFTER_MS); });
    expect(line()).toBe('Image: logo.png · not sent');
    act(() => { takeAskReference(DOC, WORDS); });
    expect(line()).toBe('Image: logo.png');
  });

  it('an image removed, or sent again with other words, did not go with the first request', () => {
    stage();
    handoffAskReferenceOnSubmit(DOC, WORDS);
    const first = shown(claimAskTurnInputs(DOC, WORDS, false));
    act(() => handoffAskReferenceOnSubmit(DOC, 'Match it'));
    expect(first()).toBe('Image: logo.png · not sent');
    const second = shown(claimAskTurnInputs(DOC, 'Match it', false));
    act(() => clearAskReference(DOC));
    expect(second()).toBe('Image: logo.png · not sent');
    expect(first()).toBe('Image: logo.png · not sent');
  });

  it('names the area only when it was marked at Send and the request read it', () => {
    const mask = new Float32Array(4);
    const line = shown(claimAskTurnInputs(DOC, 'brighter', true));
    expect(line()).toBe('');
    act(() => noteAskAreaBrushUse(mask, 'stroke'));
    expect(line()).toBe('This Area');
    expect(claimAskTurnInputs(DOC, 'warmer', false)).toBeUndefined();
  });

  it('an engine run says what its task holds after changes on the Send card', () => {
    stage();
    handoffAskReferenceOnSubmit(DOC, WORDS);
    const line = shown(claimAskTurnInputs(DOC, WORDS, true));
    act(() => { takeAskReference(DOC, WORDS); });
    act(() => noteAskTurnRun(DOC, WORDS, { area: true, image: true }));
    expect(line()).toBe('This Area · Image: logo.png');
    act(() => noteAskTurnRun(DOC, WORDS, { area: false, image: false }));
    expect(line()).toBe('Image: logo.png · not sent');
  });

  it('a later request with the same words and no image never inherits an unrecorded one', () => {
    stage();
    handoffAskReferenceOnSubmit(DOC, WORDS);
    takeAskReference(DOC, WORDS);
    handoffAskReferenceOnSubmit(DOC, WORDS);
    expect(claimAskTurnInputs(DOC, WORDS, false)).toBeUndefined();
  });

  it('is never written to either stored thread', () => {
    const message = { id: 'ask-message-1', role: 'user' as const, text: WORDS, inputsKey: 7 };
    expect(JSON.stringify(projectConversationWords([message]))).not.toContain('inputsKey');
    writeAskPhotoConversation('key', [message]);
    expect(readAskPhotoConversation('key')).toEqual([{ id: 'ask-message-1', role: 'user', text: WORDS }]);
  });
});
