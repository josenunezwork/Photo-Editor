// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { askPhotoConversationKey, writeAskPhotoConversation } from '@/lib/library/askPhotoConversations';
import type { AskMessage } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import { useAskPhotoConversationStore } from './useAskPhotoConversationStore';

it('does not put the talk on the screen a second time when its key goes away and comes back', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const key = askPhotoConversationKey('project', 1, 'photo');
  const messages: readonly AskMessage[] = [{ id: 'ask-message-1', role: 'user', text: 'Make it warmer' }];
  await writeAskPhotoConversation(key, messages);
  const restore = vi.fn();
  const view = renderHook(({ row }) => useAskPhotoConversationStore(row, messages, false, restore),
    { initialProps: { row: { key: key as string | null, reading: null, unreadable: false } } });
  view.rerender({ row: { key: null, reading: null, unreadable: false } });
  view.rerender({ row: { key, reading: null, unreadable: false } });
  await waitFor(() => expect(view.result.current).toBe(false));
  expect(restore).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});
