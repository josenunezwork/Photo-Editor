// @vitest-environment jsdom
import { conditionNotificationPolicy, operationNotificationPolicy } from '@/lib/platform/notifications';
import { renderHook, cleanup } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it } from 'vitest';

import type { EditorNotification, NotificationLifetime } from '@/lib/platform/notifications';
import { useNotificationLifetimes } from './useNotificationLifetimes';

afterEach(cleanup);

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

it('does not withdraw another document condition based on the active document state', () => {
  const notice: EditorNotification = { ...operationNotificationPolicy('b', 'info'), ...conditionNotificationPolicy('b', 'annotation-placement'), createdAt: 1, id: 1, message: 'Placement', tone: 'info' };
  const { result } = renderHook(() => {
    const [toasts, setToasts] = useState([notice]);
    useNotificationLifetimes({ documentId: 'a', inlineTextDraft: false, inlineTextDraftLocked: false, annotationPlacement: false, pixelProvenancePlacement: false }, setToasts, toasts);
    return toasts;
  });
  expect(result.current).toEqual([notice]);
});
