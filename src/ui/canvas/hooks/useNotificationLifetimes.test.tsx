// @vitest-environment jsdom
import { conditionNotificationPolicy, operationNotificationPolicy, undoableNotificationPolicy } from '@/lib/platform/notifications';
import { act, renderHook, cleanup } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it } from 'vitest';

import type { EditorNotification, NotificationLifetime } from '@/lib/platform/notifications';
import {
  SERVICE_WORKER_RELOAD_SAVING_CONDITION_KEY,
  useServiceWorkerUpdateStore,
} from '@/lib/platform/swUpdate';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useNotificationLifetimes } from './useNotificationLifetimes';

afterEach(cleanup);

it('withdraws each edit notice on its exact Undo while keeping other edits and receipts', () => {
  const store = useEditorStore.getState;
  const document = createBlankDocument(16, 16, 'Photo');
  store().setDocument(document);
  try {
    store().addGuide('vertical', 4);
    store().addGuide('vertical', 8);
    const [first, second] = store().history.undoStack;
    const receipt: EditorNotification = { ...operationNotificationPolicy(document.id, 'success'), createdAt: 0, id: 1, message: 'Exported', tone: 'success' };
    const firstEdit = { ...receipt, id: 2, message: 'Added a guide', undoCommand: new WeakRef(first!) };
    const secondEdit = { ...firstEdit, id: 3, undoCommand: new WeakRef(second!) };
    const history = [receipt, firstEdit, secondEdit];
    const { result, unmount } = renderHook(() => {
      const [toasts, setToasts] = useState<EditorNotification[]>(history);
      useNotificationLifetimes({ documentId: document.id, inlineTextDraft: false, inlineTextDraftLocked: false, annotationPlacement: false, pixelProvenancePlacement: false }, setToasts, toasts);
      return toasts;
    });
    expect(result.current).toEqual(history);
    act(() => store().undo());
    expect(result.current).toEqual([receipt, firstEdit]);
    act(() => { store().undo(); store().redo(); });
    expect(result.current).toEqual([receipt]);
    expect(history).toEqual([receipt, firstEdit, secondEdit]);
    unmount();
  } finally {
    store().setDocument(null);
  }
});

it.each<NotificationLifetime>(['inline-text-draft', 'inline-text-locked-draft', 'annotation-placement', 'pixel-provenance-placement'])('retires %s when its state ends and preserves the history occurrence', (lifetime) => {
  const notice: EditorNotification = { ...operationNotificationPolicy(null, 'info'), createdAt: 1, id: 1, message: 'State notice', tone: 'error', ...conditionNotificationPolicy('a', lifetime) };
  const event: EditorNotification = { ...operationNotificationPolicy(null, 'info'), createdAt: 2, id: 2, message: 'Event notice', tone: 'error' };
  const history = [notice, event];
  const { result, rerender } = renderHook(({ active }) => {
    const [toasts, setToasts] = useState(history);
    useNotificationLifetimes({ documentId: 'a', inlineTextDraft: active, inlineTextDraftLocked: active, annotationPlacement: active, pixelProvenancePlacement: active }, setToasts);
    return toasts;
  }, { initialProps: { active: true } });
  expect(result.current).toEqual(history);
  rerender({ active: false });
  expect(result.current).toEqual([event]);
  expect(history).toEqual([notice, event]);
});


it('retires the lock notice when unlocked while the draft remains open', () => {
  const notice: EditorNotification = { ...operationNotificationPolicy(null, 'info'), createdAt: 1, id: 1, message: 'Locked draft', tone: 'info', ...conditionNotificationPolicy('a', 'inline-text-locked-draft') };
  const { result, rerender } = renderHook(({ locked }) => {
    const [toasts, setToasts] = useState([notice]);
    useNotificationLifetimes({ documentId: 'a', inlineTextDraft: true, inlineTextDraftLocked: locked, annotationPlacement: false, pixelProvenancePlacement: false }, setToasts);
    return toasts;
  }, { initialProps: { locked: true } });
  expect(result.current).toEqual([notice]);
  rerender({ locked: false });
  expect(result.current).toEqual([]);
});

it('retires an older edit toast when a non-toast follow-up edit supersedes it while keeping unrelated and other-document notices', () => {
  const store = useEditorStore.getState;
  const document = createBlankDocument(16, 16, 'Photo');
  store().setDocument(document);
  try {
    store().addGuide('vertical', 4);
    const firstCommand = store().history.undoStack.at(-1)!;
    const receipt: EditorNotification = {
      ...operationNotificationPolicy(document.id, 'success'),
      createdAt: 0,
      id: 1,
      message: 'Exported',
      tone: 'success',
    };
    const errorNotice: EditorNotification = {
      ...operationNotificationPolicy(document.id, 'error'),
      createdAt: 1,
      id: 2,
      message: 'Save failed',
      tone: 'error',
    };
    const editToast: EditorNotification = {
      ...undoableNotificationPolicy(document.id, firstCommand),
      createdAt: 2,
      id: 3,
      message: 'Rotated 90°',
      tone: 'success',
      action: { label: 'Undo', run: () => undefined },
    };
    const otherDocEdit: EditorNotification = {
      ...undoableNotificationPolicy('other-document', firstCommand),
      createdAt: 3,
      id: 4,
      message: 'Flipped horizontally',
      tone: 'success',
    };
    const initial = [receipt, errorNotice, editToast, otherDocEdit];
    const { result, unmount } = renderHook(() => {
      const [toasts, setToasts] = useState<EditorNotification[]>(initial);
      useNotificationLifetimes({
        documentId: document.id,
        inlineTextDraft: false,
        inlineTextDraftLocked: false,
        annotationPlacement: false,
        pixelProvenancePlacement: false,
      }, setToasts, toasts);
      return toasts;
    });
    expect(result.current).toEqual(initial);
    // Simulate a follow-up edit that does not emit its own toast (e.g. a brush stroke or guide edit).
    act(() => store().addGuide('vertical', 8));
    expect(result.current).toEqual([receipt, errorNotice, otherDocEdit]);
    unmount();
  } finally {
    store().setDocument(null);
  }
});

it('keeps the newest edit toast through Undo and Redo of that edit, and retires it once a new edit lands after the Redo', () => {
  const store = useEditorStore.getState;
  const document = createBlankDocument(16, 16, 'Photo');
  store().setDocument(document);
  try {
    store().addGuide('vertical', 4);
    const command = store().history.undoStack.at(-1)!;
    const toast: EditorNotification = {
      ...undoableNotificationPolicy(document.id, command),
      createdAt: 1,
      id: 1,
      message: 'Guide added',
      tone: 'success',
      action: { label: 'Undo', run: () => undefined },
    };
    const { result, unmount } = renderHook(() => {
      const [toasts, setToasts] = useState<EditorNotification[]>([toast]);
      useNotificationLifetimes({
        documentId: document.id,
        inlineTextDraft: false,
        inlineTextDraftLocked: false,
        annotationPlacement: false,
        pixelProvenancePlacement: false,
      }, setToasts, toasts);
      return toasts;
    });
    expect(result.current).toEqual([toast]);
    // Undo moves the command to Redo: its own Undo is done, so the card leaves.
    act(() => store().undo('press'));
    expect(result.current).toEqual([]);
    // A toast shown for the redone command stays while it is the newest step, then leaves after a new edit.
    act(() => store().redo('press'));
    const redone = store().history.undoStack.at(-1)!;
    const again: EditorNotification = { ...toast, ...undoableNotificationPolicy(document.id, redone), id: 2 };
    unmount();
    const second = renderHook(() => {
      const [toasts, setToasts] = useState<EditorNotification[]>([again]);
      useNotificationLifetimes({
        documentId: document.id,
        inlineTextDraft: false,
        inlineTextDraftLocked: false,
        annotationPlacement: false,
        pixelProvenancePlacement: false,
      }, setToasts, toasts);
      return toasts;
    });
    expect(second.result.current).toEqual([again]);
    act(() => store().addGuide('vertical', 9));
    expect(second.result.current).toEqual([]);
    second.unmount();
  } finally {
    store().setDocument(null);
  }
});

it('does not withdraw another document condition based on the active document state', () => {
  const notice: EditorNotification = { ...operationNotificationPolicy('b', 'info'), ...conditionNotificationPolicy('b', 'annotation-placement'), createdAt: 1, id: 1, message: 'Placement', tone: 'info' };
  const { result } = renderHook(() => {
    const [toasts, setToasts] = useState([notice]);
    useNotificationLifetimes({ documentId: 'a', inlineTextDraft: false, inlineTextDraftLocked: false, annotationPlacement: false, pixelProvenancePlacement: false }, setToasts, toasts);
    return toasts;
  });
  expect(result.current).toEqual([notice]);
});

it('retires the service-worker saving condition toast when update reloading settles', () => {
  const savingNotice: EditorNotification = {
    ...conditionNotificationPolicy(null, SERVICE_WORKER_RELOAD_SAVING_CONDITION_KEY),
    createdAt: 1,
    id: 1,
    message: 'Saving a recovery copy before reloading…',
    tone: 'info',
  };
  const unrelated: EditorNotification = {
    ...operationNotificationPolicy('a', 'info'),
    createdAt: 2,
    id: 2,
    message: 'Exported',
    tone: 'success',
  };
  useServiceWorkerUpdateStore.setState({ reloading: true });
  try {
    const { result } = renderHook(() => {
      const [toasts, setToasts] = useState<EditorNotification[]>([savingNotice, unrelated]);
      useNotificationLifetimes({ documentId: 'a', inlineTextDraft: false, inlineTextDraftLocked: false, annotationPlacement: false, pixelProvenancePlacement: false }, setToasts, toasts);
      return toasts;
    });
    expect(result.current).toEqual([savingNotice, unrelated]);
    act(() => useServiceWorkerUpdateStore.getState().setReloading(false));
    expect(result.current).toEqual([unrelated]);
  } finally {
    useServiceWorkerUpdateStore.setState({ reloading: false });
  }
});
