// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { useDocumentTabsStore } from '@/state/documentTabsStore';

import { OPENING_NOTICE_DELAY_MS, useOpeningDocumentLabel } from './useOpeningDocumentLabel';

const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
function opening(title: string | undefined, busy = true) {
  act(() => {
    useDocumentTabsStore.getState().publish([createEmptyDocumentTab('pending', title)], 'pending');
    useDocumentTabsStore.getState().setBusy(busy);
  });
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  cleanup();
  useDocumentTabsStore.getState().setBusy(false);
  useDocumentTabsStore.getState().publish([createEmptyDocumentTab('tab')], 'tab');
  vi.useRealTimers();
});

describe('useOpeningDocumentLabel', () => {
  it('names a slow file while it opens and clears when it is in', () => {
    const { result } = renderHook(() => useOpeningDocumentLabel());
    opening('Beach');
    wait(OPENING_NOTICE_DELAY_MS - 1);
    expect(result.current).toBeNull();
    wait(1);
    expect(result.current).toBe('Opening “Beach”');
    opening('Beach', false);
    expect(result.current).toBeNull();
  });

  it('gives each file of a batch its own wait', () => {
    const { result } = renderHook(() => useOpeningDocumentLabel());
    opening('One');
    wait(OPENING_NOTICE_DELAY_MS);
    opening('Two');
    expect(result.current).toBeNull();
    wait(OPENING_NOTICE_DELAY_MS);
    expect(result.current).toBe('Opening “Two”');
  });

  it.each([undefined, 'Untitled'])('says nothing for a tab that names no file (%s)', (title) => {
    const { result } = renderHook(() => useOpeningDocumentLabel());
    opening(title);
    wait(OPENING_NOTICE_DELAY_MS * 2);
    expect(result.current).toBeNull();
  });
});
