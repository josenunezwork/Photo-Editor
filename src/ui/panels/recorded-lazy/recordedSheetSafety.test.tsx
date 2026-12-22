// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import type { RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

import { RecordedAutomationSheet } from './RecordedAutomationSheet';
import { RecordedTryOnPhotos } from './RecordedTryOnPhotos';
import { RECORDED_ASK_MODEL_COPY, RECORDED_SHEET_COPY } from './recordedSheetModel';

// No footer Close button: the header X (and Escape) is the one way out, through the same discard step.
const HEADER_CLOSE = /^Close .* dialog$/u;

function parsed() {
  const result = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!result.ok) throw new Error('fixture');
  return result.automation;
}

function fixedStep(): RecordedStepV1 {
  const brighten = parsed().steps.find((step) => step.id === 'brighten')!;
  return {
    ...brighten,
    binding: { kind: 'relative-box', of: 'canvas', x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.9 },
    candidates: [{ kind: 'role', where: { role: 'full-frame' } }],
    status: 'decided',
  } as RecordedStepV1;
}

/** A box on the product recorded after a frame step: the engine still holds this shape, so Save is off. */
function heldSteps(): RecordedStepV1[] {
  const frame = { kind: 'frame', width: 128, height: 128, square: true, margin: 0.1, marginPixels: null, subject: { role: 'subject' }, padding: 'auto' };
  const frameStep = { id: 'f', say: 'Frame', from: { historyIndex: 0, producer: 'operator-resize-canvas' }, kind: 'reframe', literal: frame, binding: { kind: 'frame', frame }, status: 'decided' } as unknown as RecordedStepV1;
  return [frameStep, { ...fixedStep(), binding: { kind: 'relative-box', of: { role: 'subject' }, x0: 0, y0: 0, x1: 1, y1: 1 } } as RecordedStepV1];
}

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

it('sheet safety: Escape with recorded steps asks first and keeps the steps; Discard closes', async () => {
  let closed = 0;
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[fixedStep()]} onClose={() => { closed += 1; }} raster={null} />);
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
  await waitFor(() => expect(screen.getByText(RECORDED_SHEET_COPY.discardQuestion)).toBeTruthy());
  expect(closed).toBe(0);
  // The question holds focus on its safe answer, and a second Escape gives that answer.
  expect(document.activeElement).toBe(screen.getByRole('button', { name: RECORDED_SHEET_COPY.keepEditing }));
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByText(RECORDED_SHEET_COPY.discardQuestion)).toBeNull());
  expect(closed).toBe(0);
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
  await waitFor(() => expect(screen.getByText(RECORDED_SHEET_COPY.discardQuestion)).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: RECORDED_SHEET_COPY.keepEditing }));
  expect(screen.queryByText(RECORDED_SHEET_COPY.discardQuestion)).toBeNull();
  expect(closed).toBe(0);
  fireEvent.click(screen.getByRole('button', { name: HEADER_CLOSE }));
  fireEvent.click(screen.getByRole('button', { name: RECORDED_SHEET_COPY.discard }));
  expect(closed).toBe(1);
});

it('sheet safety: disabled Save explains why beside the buttons; Save says where to find it', async () => {
  let closed = 0;
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={heldSteps()} onClose={() => { closed += 1; }} raster={null} />);
  const reason = screen.getByTestId('recorded-save-reason');
  expect(reason.textContent).toMatch(/can’t repeat yet/u);
  fireEvent.click(screen.getByRole('button', { name: RECORDED_SHEET_COPY.deleteStep + ': Frame' }));
  await waitFor(() => expect(screen.queryByTestId('recorded-save-reason')).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: RECORDED_SHEET_COPY.save }));
  await waitFor(() => expect(document.body.textContent).toMatch(/Run Automation…/u));
  expect(document.body.textContent).toMatch(/Automation saved/u);
  // Saved work closes without asking.
  fireEvent.click(screen.getByRole('button', { name: HEADER_CLOSE }));
  expect(closed).toBe(1);
});

it('sheet safety: the place menu comes before Delete step and the name field is labelled', () => {
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[fixedStep()]} onClose={() => undefined} raster={null} />);
  const select = screen.getByRole('combobox', { name: 'Where: ' + fixedStep().say });
  const del = screen.getByRole('button', { name: RECORDED_SHEET_COPY.deleteStep + ': ' + fixedStep().say });
  expect(select.compareDocumentPosition(del) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByRole('textbox', { name: RECORDED_SHEET_COPY.nameLabel })).toBeTruthy();
});

it('ask card copy never says nothing leaves beside Send', () => {
  expect(RECORDED_ASK_MODEL_COPY.onDevice).not.toMatch(/nothing leaves/iu);
  expect(RECORDED_ASK_MODEL_COPY.onDevice).toMatch(/Nothing has been sent/u);
});

it('try on photos: shows progress right after picking and a clear error when none can be read', async () => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  render(<RecordedTryOnPhotos automation={parsed()} decode={async () => { await gate; throw new Error('bad'); }} />);
  const input = screen.getByLabelText(/Choose/u) as HTMLInputElement;
  const files = [new File(['a'], 'a.png'), new File(['b'], 'b.png'), new File(['c'], 'c.png')];
  fireEvent.change(input, { target: { files } });
  await waitFor(() => expect(document.body.textContent).toMatch(/Trying on 3 photos/u));
  release();
  await waitFor(() => expect(document.body.textContent).toMatch(/None of the 3 photos could be read/u));
});

it('sheet footer: no footer Close beside Run, Save to file and Save; the header X still asks before discarding', () => {
  let closed = 0;
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[fixedStep()]} onClose={() => { closed += 1; }} raster={null} />);
  expect(screen.queryByRole('button', { name: RECORDED_SHEET_COPY.close })).toBeNull();
  expect(screen.getByRole('button', { name: RECORDED_SHEET_COPY.saveToFile })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: HEADER_CLOSE }));
  expect(screen.getByText(RECORDED_SHEET_COPY.discardQuestion)).toBeTruthy();
  expect(closed).toBe(0);
});
