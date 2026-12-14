// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import { RECORDED_REPLAY_DRAFT_COPY } from '@/lib/automation/recorded/useRecordedReplayDraft';

// Behaves like LocalSegmentationRuntime.withLogits: one active run plus one queued; a third call at once is refused
// with "busy" (review round 1, agy-neon). A busy runtime must never read as "Couldn't check for people".
const people = vi.hoisted(() => ({ inFlight: 0, maxInFlight: 0, checked: 0, refused: 0 }));
vi.mock('@/ui/canvas/segmentation-lazy/projectPhotoSubjectAnalyzer', () => ({
  detectProjectPhotoPeople: async () => {
    if (people.inFlight >= 2) { people.refused += 1; throw new Error('Local segmentation runtime is busy.'); }
    people.inFlight += 1;
    people.maxInFlight = Math.max(people.maxInFlight, people.inFlight);
    try {
      await new Promise((resolve) => setTimeout(resolve, 25));
      people.checked += 1;
      return 'clear';
    } finally { people.inFlight -= 1; }
  },
  localProjectPhotoPeopleModel: () => ({}),
}));
import { RecordedTryOnPhotos } from './RecordedTryOnPhotos';

afterEach(cleanup);

it('Try on checks three photos for people one at a time, so a busy model never holds a clear photo', async () => {
  const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!parsed.ok) throw new Error('fixture');
  expect(parsed.automation.constraints).toContainEqual({ kind: 'hold-if', role: 'person', present: true });
  const shot = { width: 8, height: 8, data: new Uint8Array(256).fill(240) };
  const decode = vi.fn(async (file: File) => ({ photoId: file.name, name: file.name, pixels: shot }));
  render(<RecordedTryOnPhotos automation={parsed.automation} decode={decode} />);
  const input = screen.getByLabelText(RECORDED_REPLAY_DRAFT_COPY.pick) as HTMLInputElement;
  const files = ['a.png', 'b.png', 'c.png'].map((name) => new File([new Uint8Array(1)], name, { type: 'image/png' }));
  fireEvent.change(input, { target: { files } });
  await screen.findAllByRole('listitem', { name: /a\.png|b\.png|c\.png/u }, { timeout: 3000 });
  expect({ checked: people.checked, refused: people.refused, maxInFlight: people.maxInFlight }).toEqual({ checked: 3, refused: 0, maxInFlight: 1 });
  expect(screen.queryAllByText(/Couldn't check for people/u)).toEqual([]);
});
