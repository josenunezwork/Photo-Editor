// @vitest-environment jsdom
import { renderHook, cleanup } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it } from 'vitest';

import type { EditorNotification, NotificationLifetime } from '@/lib/platform/notifications';
import { useNotificationLifetimes } from './useNotificationLifetimes';

afterEach(cleanup);

it.each<NotificationLifetime>(['inline-text-draft', 'inline-text-locked-draft', 'annotation-placement', 'pixel-provenance-placement'])('retires %s when its state ends and preserves the history occurrence', (lifetime) => {
  const notice: EditorNotification = { createdAt: 1, id: 1, message: 'State notice', tone: 'error', lifetime };
  const event: EditorNotification = { createdAt: 2, id: 2, message: 'Event notice', tone: 'error' };
  const history = [notice, event];
  const { result, rerender } = renderHook(({ active }) => {
    const [toasts, setToasts] = useState(history);
    useNotificationLifetimes({ inlineTextDraft: active, inlineTextDraftLocked: active, annotationPlacement: active, pixelProvenancePlacement: active }, setToasts);
    return toasts;
  }, { initialProps: { active: true } });
  expect(result.current).toEqual(history);
  rerender({ active: false });
  expect(result.current).toEqual([event]);
  expect(history).toEqual([notice, event]);
});


it('retires the lock notice when unlocked while the draft remains open', () => {
  const notice: EditorNotification = { createdAt: 1, id: 1, message: 'Locked draft', tone: 'info', lifetime: 'inline-text-locked-draft' };
  const { result, rerender } = renderHook(({ locked }) => {
    const [toasts, setToasts] = useState([notice]);
    useNotificationLifetimes({ inlineTextDraft: true, inlineTextDraftLocked: locked, annotationPlacement: false, pixelProvenancePlacement: false }, setToasts);
    return toasts;
  }, { initialProps: { locked: true } });
  expect(result.current).toEqual([notice]);
  rerender({ locked: false });
  expect(result.current).toEqual([]);
});
