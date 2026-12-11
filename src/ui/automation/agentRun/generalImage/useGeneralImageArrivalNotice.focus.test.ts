// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useGeneralImageArrivalNotice } from './useGeneralImageArrivalNotice';

const host = vi.hoisted(() => ({ engine: null as unknown, focus: null as null | (() => void) }));
vi.mock('@/lib/platform/host/platformHost', () => ({
  getPlatformHost: () => ({ window: { focus: () => host.focus?.() }, background: null, folders: null, engine: host.engine }),
}));

afterEach(() => {
  cleanup();
  host.focus = null;
  vi.unstubAllGlobals();
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
});

it('clicking the arrival notice brings the editor forward through the platform host', () => {
  const handles = [] as { onclick: ((event: Event) => void) | null; close: () => void }[];
  vi.stubGlobal('Notification', Object.assign(vi.fn(() => {
    const handle = { onclick: null as ((event: Event) => void) | null, close: vi.fn() };
    handles.push(handle);
    return handle;
  }), { permission: 'granted' as NotificationPermission, requestPermission: vi.fn() }));
  const focus = vi.fn();
  host.focus = focus;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });

  renderHook(() => useGeneralImageArrivalNotice({ taskId: 'task-1', candidateId: 'cand-1', activeResultPhase: true, container: null }));
  expect(handles).toHaveLength(1);
  expect(focus).not.toHaveBeenCalled();
  handles[0]!.onclick?.(new Event('click'));
  expect(focus).toHaveBeenCalledTimes(1);
});
