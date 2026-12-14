// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { RecordedTryOnPhotos, unreadableLabelV1 } from '@/ui/panels/recorded-lazy/RecordedTryOnPhotos';

afterEach(cleanup);

const step = {
  id: 'b1', say: 'Brightness contrast on the whole photo', from: { historyIndex: 0, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 'b1', kind: 'adjust', intent: 'Recorded brightness contrast', where: { role: 'full-frame' }, node: { type: 'brightness-contrast', params: { brightness: 0.2 } } },
  binding: { kind: 'role', where: { role: 'full-frame' } }, status: 'decided',
} as unknown as RecordedStepV1;
const automation = { schema: 'recorded-automation-v1', id: 'a1', name: 'Test', createdAt: '2026-12-13T00:00:00.000Z', steer: null, constraints: [], steps: [step] } as RecordedAutomationV1;

function pixels(width: number, height: number) {
  const data = new Uint8Array(width * height * 4).fill(245);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { width, height, data };
}

const pngs = (count: number) => Array.from({ length: count }, (_, i) => new File(['x'], 'p' + String(i + 1) + '.png', { type: 'image/png' }));

it('the visible label shows focus when the hidden file input has it', () => {
  render(<RecordedTryOnPhotos automation={automation} />);
  const input = screen.getByLabelText('Choose Photos…');
  expect(input.className).toContain('sr-only');
  expect(input.closest('label')!.className).toContain('focus-ring-within');
});

it('picking five photos tries three and says so', async () => {
  const names: string[] = [];
  render(<RecordedTryOnPhotos automation={automation} decode={async (file) => { names.push(file.name); return { photoId: file.name, name: file.name, pixels: pixels(32, 32) }; }} />);
  fireEvent.change(screen.getByLabelText('Choose Photos…'), { target: { files: pngs(5) } });
  await waitFor(() => expect(screen.getAllByRole('listitem').length).toBeGreaterThan(0));
  expect(names).toEqual(['p1.png', 'p2.png', 'p3.png']);
  expect(screen.getByText('Tried the first 3 of 5 photos.')).toBeTruthy();
});

it('picking three photos adds no left-out note', async () => {
  render(<RecordedTryOnPhotos automation={automation} decode={async (file) => ({ photoId: file.name, name: file.name, pixels: pixels(32, 32) })} />);
  fireEvent.change(screen.getByLabelText('Choose Photos…'), { target: { files: pngs(3) } });
  await waitFor(() => expect(screen.getAllByRole('listitem').length).toBeGreaterThan(0));
  expect(document.body.textContent).not.toMatch(/Tried the first/);
});

it('a passing step shows a tick and keeps "Applies" for screen readers only', async () => {
  render(<RecordedTryOnPhotos automation={automation} decode={async (file) => ({ photoId: file.name, name: file.name, pixels: pixels(32, 32) })} />);
  fireEvent.change(screen.getByLabelText('Choose Photos…'), { target: { files: pngs(1) } });
  await waitFor(() => expect(screen.getAllByRole('listitem').length).toBeGreaterThan(0));
  const applies = screen.getByText('Applies');
  expect(applies.className).toContain('sr-only');
  expect(document.body.textContent).not.toContain('· Applies');
});

it('the unreadable line is one short sentence', () => {
  expect(unreadableLabelV1(3, 3)).toBe('None of the 3 photos could be read.');
  expect(unreadableLabelV1(1, 1)).toBe('The photo could not be read.');
  expect(unreadableLabelV1(1, 3)).toBe('1 photo could not be read.');
});
