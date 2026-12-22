// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { RECORDED_REPLAY_DRAFT_COPY } from '@/lib/automation/recorded/useRecordedReplayDraft';
import { RecordedTryOnPhotos } from '@/ui/panels/recorded-lazy/RecordedTryOnPhotos';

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

it('picking three photos adds no left-out note', async () => {
  render(<RecordedTryOnPhotos automation={automation} decode={async (file) => ({ photoId: file.name, name: file.name, pixels: pixels(32, 32) })} />);
  fireEvent.change(screen.getByLabelText(RECORDED_REPLAY_DRAFT_COPY.pick), { target: { files: pngs(3) } });
  await waitFor(() => expect(screen.getAllByRole('listitem').length).toBeGreaterThan(0));
  expect(document.body.textContent).not.toMatch(/Tried the first/);
});

it('a passing step shows a tick and keeps "Applies" for screen readers only', async () => {
  render(<RecordedTryOnPhotos automation={automation} decode={async (file) => ({ photoId: file.name, name: file.name, pixels: pixels(32, 32) })} />);
  fireEvent.change(screen.getByLabelText(RECORDED_REPLAY_DRAFT_COPY.pick), { target: { files: pngs(1) } });
  await waitFor(() => expect(screen.getAllByRole('listitem').length).toBeGreaterThan(0));
  const applies = screen.getByText('Applies');
  expect(applies.className).toContain('sr-only');
  expect(document.body.textContent).not.toContain('· Applies');
});
