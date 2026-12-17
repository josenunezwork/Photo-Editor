// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';

vi.mock('@/lib/automation/provider/desktopCliProviderTurn', async (original) => ({
  ...(await original<object>()),
  desktopCliProviderSourcesV1: async () => [
    { id: 'claude', kind: 'cli', label: 'Claude Code 2.1.37 CLI', billing: 'own-account', availability: 'offered' },
  ],
}));
import { askNoteGlyphV1, AskSentNoteV1, RecordedSteerAskCard } from './RecordedSteerAskCard';
import { askSentNoteV1, RECORDED_ASK_MODEL_COPY, type RecordedAskSendSnapshotV1 } from './recordedSheetModel';

afterEach(() => cleanup());

const snap: RecordedAskSendSnapshotV1 = { sourceId: 'claude', recipient: 'Claude Code', text: 'T', pictureDigest: null };

describe('on-device glyph', () => {
  it('carries no tick beside the not-sent sentence', () => {
    const { container } = render(<AskSentNoteV1 attempt={snap} lastSent={null} matches={false} phase="not-sent" />);
    expect(container.querySelector('svg')?.getAttribute('class') ?? '').not.toMatch(/check/);
  });
});

describe('askNoteGlyphV1', () => {
  it('picks one glyph per consent state', () => {
    expect(askNoteGlyphV1('never', null, null, false)).toBe('on-device');
    expect(askNoteGlyphV1('sending', snap, null, false)).toBe('sending');
    expect(askNoteGlyphV1('sent', snap, snap, true)).toBe('sent');
    expect(askNoteGlyphV1('sent', snap, snap, false)).toBe('stale');
    expect(askNoteGlyphV1('never', null, snap, false)).toBe('stale');
    expect(askNoteGlyphV1('not-sent', snap, null, false)).toBe('on-device');
    expect(askNoteGlyphV1('not-sent', snap, snap, true)).not.toBe('sent');
    expect(askNoteGlyphV1('not-sent', snap, snap, false)).toBe('stale');
    expect(askNoteGlyphV1('unknown', snap, null, false)).toBe('unknown');
  });
});

describe('AskSentNoteV1', () => {
  it.each([
    ['never', null, null, false, 'on-device'],
    ['sending', snap, null, false, 'sending'],
    ['sent', snap, snap, true, 'sent'],
    ['sent', snap, snap, false, 'stale'],
    ['unknown', snap, null, false, 'unknown'],
  ] as const)('%s keeps the full sentence in words and shows a hidden glyph', (phase, attempt, last, matches, glyph) => {
    const sentence = askSentNoteV1(phase, attempt, last, matches);
    const { container } = render(<AskSentNoteV1 attempt={attempt} lastSent={last} matches={matches} phase={phase} />);
    const line = screen.getByText(sentence);
    expect(line.textContent).toBe(sentence);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('[data-glyph]')?.getAttribute('data-glyph')).toBe(glyph);
    if (glyph === 'sending') expect(svg?.getAttribute('data-ask-mark-working')).toBe('true');
  });
  it('the on-device sentence is unchanged', () => {
    render(<AskSentNoteV1 attempt={null} lastSent={null} matches={false} phase="never" />);
    expect(screen.getByText(RECORDED_ASK_MODEL_COPY.onDevice)).toBeTruthy();
  });
});

it('steer card: recipient badge glyph and on-device glyph, words kept', async () => {
  const automation = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!automation.ok) throw new Error('fixture');
  const { container } = render(<RecordedSteerAskCard automation={automation.automation} documentId="d" onKeep={() => undefined} phrases={['brighter']} />);
  await screen.findByRole('combobox');
  expect(container.querySelector('[data-glyph="recipient"] svg')?.getAttribute('aria-hidden')).toBe('true');
  expect(container.querySelector('[data-glyph="on-device"]')).toBeTruthy();
  expect(screen.getByText(RECORDED_ASK_MODEL_COPY.onDevice)).toBeTruthy();
});
