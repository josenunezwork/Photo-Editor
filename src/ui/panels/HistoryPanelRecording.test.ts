import { afterEach, expect, it } from 'vitest';

import type { Command } from '@/state/history';

import { endHistoryRecording, historyRecordingStart, startHistoryRecording, useHistoryRecordingStore } from './HistoryPanelRecording';

const step = (label: string): Command => ({ label, do: () => undefined, undo: () => undefined });

afterEach(endHistoryRecording);

it('a recording keeps its own steps when a person undoes past its start, redoes, or History drops old steps', () => {
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(step) as [Command, Command, Command, Command];
  startHistoryRecording('photo', [a, b]);
  const session = useHistoryRecordingStore.getState().session!;
  expect(historyRecordingStart(session, [a, b])).toBe(2);
  expect(historyRecordingStart(session, [a, b, c])).toBe(2);
  expect(historyRecordingStart(session, [a])).toBe(1);
  expect(historyRecordingStart(session, [a, d])).toBe(1);
  expect(historyRecordingStart(session, [b, c, d])).toBe(1);
  expect(historyRecordingStart(session, [c, d])).toBe(0);
});
