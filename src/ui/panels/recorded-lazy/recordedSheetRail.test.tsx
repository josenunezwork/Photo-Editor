// @vitest-environment jsdom
// rec-sheetdesign: the step rail shows progress as structure. Each stage's state comes only from what the sheet knows,
// and its numbers stay reachable as the stage's accessible name. Synthetic steps only.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import type { RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

import { RecordedAutomationSheet } from './RecordedAutomationSheet';
import { AskSentNoteV1, AskWhatIsSentV1 } from './RecordedSteerAskCard';
import { askSentPartsV1, placeChoiceShortV1, RECORDED_ASK_SEND_COPY, RECORDED_RAIL_COPY, RECORDED_SHEET_COPY, recordedSheetRailV1 } from './recordedSheetModel';

const base = { steps: 3, undecided: 0, held: 0, rules: 0, notUnderstood: 0, checkSent: false, saved: false };
const states = (input: Partial<typeof base>) => recordedSheetRailV1({ ...base, ...input }).map((stage) => stage.key + ':' + stage.state);

function steps(): RecordedStepV1[] {
  const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!parsed.ok) throw new Error('fixture');
  return [...parsed.automation.steps];
}

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

it('rail: each stage reads its state from the sheet, never more', () => {
  expect(states({})).toEqual(['record:done', 'guide:optional', 'check:optional', 'try:optional', 'save:ready']);
  expect(states({ undecided: 2 })).toContain('check:needs');
  expect(recordedSheetRailV1({ ...base, undecided: 2 })[2]!.detail).toBe('2 steps to decide');
  expect(states({ checkSent: true })).toContain('check:done');
  expect(states({ rules: 1 })).toContain('guide:done');
  expect(states({ rules: 1, notUnderstood: 1 })).toContain('guide:needs');
  expect(states({ held: 1 })).toContain('save:blocked');
  expect(recordedSheetRailV1({ ...base, held: 1 })[4]!.detail).toBe(RECORDED_RAIL_COPY.held);
  expect(states({ saved: true })).toContain('save:done');
  expect(states({ steps: 0, saved: true })).toEqual(['record:blocked', 'guide:blocked', 'check:blocked', 'try:blocked', 'save:blocked']);
});

it('rail in the sheet: stages are named buttons with their numbers; Save turns done only for the draft saved', async () => {
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={steps()} onClose={() => undefined} raster={null} />);
  const rail = document.querySelector('ol[data-rail]')!;
  expect([...rail.querySelectorAll('li')].map((li) => li.getAttribute('data-rail-state'))).toEqual(['done', 'optional', 'optional', 'optional', 'ready']);
  expect(screen.getByRole('button', { name: 'Record: 4 steps' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: RECORDED_SHEET_COPY.save }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save: ' + RECORDED_RAIL_COPY.saved })).toBeTruthy());
  fireEvent.change(screen.getByRole('textbox', { name: RECORDED_SHEET_COPY.nameLabel }), { target: { value: 'Another name' } });
  expect(screen.getByRole('button', { name: 'Save: ' + RECORDED_RAIL_COPY.ready })).toBeTruthy();
});

// ── Second pass: shorter words, same facts ─────────────────────────────────────────

it('place menu: short words for where, the full wording kept for anything unrecognised', () => {
  expect(placeChoiceShortV1({ kind: 'role', where: { role: 'subject' } } as never)).toBe('Every photo · product');
  expect(placeChoiceShortV1({ kind: 'relative-box', of: 'canvas', x0: 0, y0: 0, x1: 1, y1: 1 } as never)).toBe('Same spot');
  expect(placeChoiceShortV1({ kind: 'literal' } as never)).toBe('As recorded');
  expect(placeChoiceShortV1({ kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0, size: 0.2 } as never)).toMatch(/^Bottom center · /u);
});

it('what is sent: one compact line, the full sentence kept for screen readers and the tooltip', () => {
  const { container } = render(<AskWhatIsSentV1 parts={askSentPartsV1('compile')} sentence={RECORDED_ASK_SEND_COPY.whatIsSent} />);
  const line = container.querySelector('[data-what-is-sent]')!;
  expect(line.getAttribute('title')).toBe(RECORDED_ASK_SEND_COPY.whatIsSent);
  expect(line.querySelector('.sr-only')?.textContent).toBe(RECORDED_ASK_SEND_COPY.whatIsSent);
  expect(line.querySelector('[aria-hidden="true"]:not(svg)')?.textContent).toBe('Sends: step names · choices · guide text · no photo');
  expect(askSentPartsV1('compile-picture')).not.toContain('no photo');
  expect(askSentPartsV1('compile-picture')).toContain('marked-up picture');
});

it('sent note: off screen before any Send, on screen once something was sent', () => {
  const snap = { sourceId: 'claude', recipient: 'Claude Code', text: 'T', pictureDigest: null };
  const { container, rerender } = render(<AskSentNoteV1 attempt={null} lastSent={null} matches={false} phase="never" />);
  expect(container.querySelector('[role="status"]')?.className).toBe('sr-only');
  rerender(<AskSentNoteV1 attempt={snap} lastSent={snap} matches phase="sent" />);
  expect(container.querySelector('[role="status"]')?.className).not.toContain('sr-only');
  rerender(<AskSentNoteV1 attempt={snap} lastSent={null} matches={false} phase="sending" />);
  expect(container.querySelector('[role="status"]')?.className).not.toContain('sr-only');
  rerender(<AskSentNoteV1 attempt={snap} lastSent={null} matches={false} phase="not-sent" />);
  expect(container.querySelector('[role="status"]')?.className).not.toContain('sr-only');
});
