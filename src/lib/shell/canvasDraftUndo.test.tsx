// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useAskDraftUndo } from '@/ui/automation/agentRun/creative/partner/host/useAskDraftUndo';
import { useOnePictureUndo } from '@/ui/automation/agentRun/generalImage/useOnePictureUndo';
import { useRunningJobUndo } from '@/ui/canvas/hooks/useRunningJobUndo';
import { canvasDraftUndoLabel, noteCanvasDraft, refreshCanvasDraftLabels, registerCanvasDrag, registerCanvasDraftUndo, undoCanvasDraft } from './canvasDraftUndo';

/** Starts one thing on the photo and returns whether it is still there. */
type Start = () => () => boolean;

const askDraft = (open: { draft: string | null; reading: boolean }, isKeepReturning = false): (() => boolean) => {
  renderHook(() => useAskDraftUndo({
    photo: 'photo', draft: () => open.draft, isReading: () => open.reading, isKeepReturning: () => isKeepReturning, stop: () => { open.reading = false; },
    putAway: () => { open.draft = null; return true; }, canReturn: () => true, bringBack: () => true, isReturning: () => false,
  }));
  return () => open.draft !== null || open.reading;
};
const runningJob = (writing: object | null) => {
  const say = vi.fn(), cancel = vi.fn(), writingRef = { current: writing };
  const { result } = renderHook(() => useRunningJobUndo({ writingRef, busyRef: { current: new Set() }, busyLabel: null, say }));
  return { result, say, cancel };
};

const KINDS: readonly (readonly [string, string, Start])[] = [
  ['a drag', 'Drag', () => {
    let live = true;
    registerCanvasDrag({ label: () => (live ? 'Drag' : null), drop: () => { live = false; } });
    refreshCanvasDraftLabels();
    return () => live;
  }],
  ['a path', 'Path Point', () => {
    let points: object[] = [{}];
    const read = () => (points.length ? { kind: 'path', label: 'Path Point', points } : null);
    registerCanvasDraftUndo({ read, stepBack: () => { points = []; } });
    noteCanvasDraft(read());
    return () => points.length > 0;
  }],
  ['a picture that waits for Keep', 'Ask: new picture', () => {
    let here = true;
    renderHook(() => useOnePictureUndo({ picture: 'task', discarded: false, canReturn: () => true, bringBack: () => undefined, takeBack: () => { here = false; return true; } }));
    return () => here;
  }],
  ['the draft of Ask', 'Ask Draft', () => askDraft({ draft: 'draft', reading: false })],
  ['a request Ask is reading', 'Ask Request', () => askDraft({ draft: null, reading: true })],
  ['a running job', 'Denoise', () => {
    const { result, cancel } = runningJob(null);
    act(() => result.current.setCancellableBusyWork({ cancel, label: 'Denoise · 25%', owner: {} }));
    return () => cancel.mock.calls.length === 0;
  }],
];

const steps = () => useEditorStore.getState().history.undoStack.length;
/** What the keyboard, the menu and the History panel do. */
const undo = () => act(() => { if (!undoCanvasDraft()) useEditorStore.getState().undo('press'); });

describe('Undo with something open or running over an older step', () => {
  beforeEach(() => {
    useEditorStore.setState({ document: createBlankDocument(4, 4, 'Photo') });
    act(() => useEditorStore.getState().addLayer());
  });
  afterEach(() => { cleanup(); registerCanvasDrag({ label: () => null, drop: () => undefined })(); registerCanvasDraftUndo({ read: () => null, stepBack: () => undefined })(); });

  it.each(KINDS)('ends %s, and the older step goes only with the next press', (_name, label, start) => {
    const before = steps(), isThere = start();
    expect(canvasDraftUndoLabel()).toBe(label);
    undo();
    expect(isThere()).toBe(false);
    expect(steps()).toBe(before);
    undo();
    expect(steps()).toBe(before - 1);
  });

  it('takes the older step while the draft of an undone Keep is still on its way back', () => {
    const before = steps(), isThere = askDraft({ draft: null, reading: true }, true);
    undo();
    expect(steps()).toBe(before - 1);
    expect(isThere()).toBe(true);
  });

  it('keeps a job that is already writing its result, and says so', () => {
    const slot = {}, { result, say, cancel } = runningJob(slot), before = steps();
    act(() => result.current.setCancellableBusyWork({ cancel, label: 'Fill', owner: slot }));
    act(() => result.current.setCancellableBusyWork(null));
    undo();
    expect(cancel).not.toHaveBeenCalled();
    expect(say).toHaveBeenCalledOnce();
    expect(steps()).toBe(before);
  });
});
