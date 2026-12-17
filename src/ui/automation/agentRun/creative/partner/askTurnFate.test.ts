// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useEditorStore } from '@/state/editorStore';
import { useAskKeepStanding } from './AskTurnGlyph';
import { askKeepDropped, askTurnFate, askTurnKey, readAskKeepStanding, type AskKeepSightings } from './askTurnFate';
import { rememberAskKeepReceipt } from './host/askDocumentConversations';

type Command = ReturnType<typeof useEditorStore.getState>['history']['undoStack'][number];

const kept = { id: 'ask-message-1', text: 'More vivid', reply: 'More vivid, +30 %', replyDrafted: true, unkept: false } as const;
const later = { id: 'ask-message-2', text: 'Warmer', reply: 'Warmer, +12', replyDrafted: true, unkept: true } as const;
const KEY = askTurnKey(kept);
const receipts = new Map<string, readonly string[]>([['keep', [KEY]], ['other', [askTurnKey(later)]]]);
const turnsOf = (command: string) => receipts.get(command);

describe('askTurnFate from History', () => {
  it('reads kept on the very next render when the Keep and its receipt land together, with another request after it', () => {
    const before = useEditorStore.getState().history;
    const command = { label: 'Keep' } as unknown as Command;
    try {
      const { result } = renderHook(() => useAskKeepStanding());
      act(() => {
        useEditorStore.setState({ history: { ...before, undoStack: [command] } });
        rememberAskKeepReceipt(command, { restorable: null, requests: [kept.text], turns: [KEY] });
      });
      // The next request has been sent: the kept turn is no longer the newest, and still reads kept.
      expect(askTurnFate(kept, result.current)).toBe('kept');
      expect(askTurnFate(later, result.current)).toBe('draft');
      expect(result.current.top?.has(KEY)).toBe(true);
    } finally {
      useEditorStore.setState({ history: before });
    }
  });

  it('reads undone while the Keep waits in Redo, and said when History holds it neither way', () => {
    expect(askTurnFate(kept, readAskKeepStanding([], ['keep'], turnsOf))).toBe('undone');
    expect(askTurnFate(kept, readAskKeepStanding(['keep'], [], turnsOf))).toBe('kept');
    expect(askTurnFate(kept, readAskKeepStanding([], [], turnsOf))).toBe('said');
  });

  it('names the turns at the top of Undo and Redo only', () => {
    const keeps = readAskKeepStanding(['keep', 'other'], [], turnsOf);
    expect(keeps.top?.has(KEY)).toBe(false);
    expect(keeps.top?.has(askTurnKey(later))).toBe(true);
    expect(readAskKeepStanding(['other'], ['keep'], turnsOf).redoTop?.has(KEY)).toBe(true);
  });

  it('calls a Keep dropped only when it left Redo, never when it was trimmed off the oldest end of Undo', () => {
    const cleared: AskKeepSightings = new Map();
    readAskKeepStanding([], ['keep'], turnsOf, cleared);
    expect(askKeepDropped(kept, readAskKeepStanding(['edit'], [], turnsOf, cleared))).toBe(true);
    const trimmed: AskKeepSightings = new Map();
    readAskKeepStanding(['keep'], [], turnsOf, trimmed);
    expect(askKeepDropped(kept, readAskKeepStanding(['edit'], [], turnsOf, trimmed))).toBe(false);
    // Redo brings it back: it stands again and is no longer dropped.
    const redone: AskKeepSightings = new Map();
    readAskKeepStanding([], ['keep'], turnsOf, redone);
    expect(askKeepDropped(kept, readAskKeepStanding(['keep'], [], turnsOf, redone))).toBe(false);
  });
});
