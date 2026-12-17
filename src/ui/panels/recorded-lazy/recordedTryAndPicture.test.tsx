// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import { RECORDED_REPLAY_DRAFT_COPY } from '@/lib/automation/recorded/useRecordedReplayDraft';

const calls: { compile: unknown[]; pack: unknown[]; mint: unknown[] } = { compile: [], pack: [], mint: [] };
vi.mock('@/lib/automation/provider/desktopCliProviderTurn', async (original) => ({
  ...(await original<object>()),
  desktopCliProviderSourcesV1: async () => [{ id: 'claude', kind: 'cli', label: 'CLI', billing: 'own-account', availability: 'offered' }],
}));
vi.mock('@/lib/automation/recorded/recordedContextPacket', async (original) => ({
  ...(await original<object>()),
  packRecordedCompileRequestV1: async (_steps: unknown, _contexts: unknown, options: unknown) => { calls.pack.push(options); return { ok: true, packet: {} }; },
  recordedCompilePromptV1: () => 'PROMPT',
}));
vi.mock('@/lib/automation/recorded/recordedModelCompile', async (original) => ({
  ...(await original<object>()),
  mintRecordedCompileGrantV1: (input: unknown) => { calls.mint.push(input); return {}; },
  compileUndecidedStepsWithModelV1: async (input: unknown) => { calls.compile.push(input); return { status: 'refused', turns: 0, reason: 'nothing-to-decide' }; },
}));
vi.mock('@/lib/automation/recorded/recordedAnnotatedImage', async (original) => ({
  ...(await original<object>()),
  renderRecordedAnnotatedImageV1: async () => ({
    jpeg: new Uint8Array([0xff, 0xd8, 1, 2]), pixelDigest: 'pix', bytesDigest: 'bytes', width: 2, height: 2, quality: 70,
    crop: { x0: 0, y0: 0, x1: 1, y1: 1 }, legend: [], legendText: 'LEGEND',
  }),
}));
// The fixture has "Skip photos with a person", so Try on runs the people check (rec-people); jsdom has no model.
const people = vi.hoisted(() => ({ checked: 0 }));
vi.mock('@/ui/canvas/segmentation-lazy/projectPhotoSubjectAnalyzer', () => ({
  detectProjectPhotoPeople: async () => { people.checked += 1; return 'clear'; },
  localProjectPhotoPeopleModel: () => ({}),
}));
import { RecordedAskModelCard } from './RecordedAskModelCard';
import { RecordedTryOnPhotos, RECORDED_PICTURE_COPY } from './RecordedTryOnPhotos';

beforeEach(() => {
  calls.compile.length = 0; calls.pack.length = 0; calls.mint.length = 0;
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:picture');
  globalThis.URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

function automation() {
  const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!parsed.ok) throw new Error('fixture');
  return { ...parsed.automation, steps: parsed.automation.steps.map((step, index) => (index === 0 ? { ...step, status: 'needs-decision' as const } : step)) };
}
const raster = { width: 4, height: 4, data: new Uint8Array(64).fill(200) };

it('the picture tick is off by default and Send stays text only', async () => {
  render(<RecordedAskModelCard automation={automation()} contexts={new Map()} documentId="d1" onDecided={() => undefined} raster={raster} />);
  const tick = await screen.findByRole('checkbox', { name: RECORDED_PICTURE_COPY.tick });
  expect((tick as HTMLInputElement).checked).toBe(false);
  expect(screen.queryByRole('img', { name: RECORDED_PICTURE_COPY.thumbnail })).toBeNull();
  const send = screen.getByRole('button', { name: 'Send' });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  await waitFor(() => expect(calls.compile).toHaveLength(1));
  expect(calls.compile[0]).toMatchObject({ includeImage: false });
  expect(calls.mint[0]).toMatchObject({ imageBytesDigest: null });
});

it('ticking shows the exact picture, packs its digests and sends those bytes under a grant bound to them', async () => {
  render(<RecordedAskModelCard automation={automation()} contexts={new Map()} documentId="d1" onDecided={() => undefined} raster={raster} />);
  fireEvent.click(await screen.findByRole('checkbox', { name: RECORDED_PICTURE_COPY.tick }));
  const img = await screen.findByRole('img', { name: RECORDED_PICTURE_COPY.thumbnail });
  expect(img.getAttribute('src')).toBe('blob:picture');
  await waitFor(() => expect(calls.pack.at(-1)).toMatchObject({ image: { digest: 'pix', bytesDigest: 'bytes', legend: 'LEGEND' } }));
  const send = screen.getByRole('button', { name: 'Send' });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  await waitFor(() => expect(calls.compile).toHaveLength(1));
  expect(calls.compile[0]).toMatchObject({ includeImage: true, image: { pixelDigest: 'pix' } });
  expect(Array.from((calls.compile[0] as { image: { jpeg: Uint8Array } }).image.jpeg)).toEqual([0xff, 0xd8, 1, 2]);
  expect(calls.mint[0]).toMatchObject({ imageBytesDigest: 'bytes' });
});

it('no recording picture: no tick is offered', async () => {
  render(<RecordedAskModelCard automation={automation()} contexts={new Map()} documentId="d1" onDecided={() => undefined} raster={null} />);
  await screen.findByRole('button', { name: 'Send' });
  expect(screen.queryByRole('checkbox', { name: RECORDED_PICTURE_COPY.tick })).toBeNull();
});

it('Try on 3 photos lists a tick or a reason per step for each picked photo', async () => {
  const shot = { width: 8, height: 8, data: new Uint8Array(256).fill(240) };
  const decode = vi.fn(async (file: File) => ({ photoId: file.name, name: file.name, pixels: shot }));
  render(<RecordedTryOnPhotos automation={automation()} decode={decode} />);
  const input = screen.getByLabelText(RECORDED_REPLAY_DRAFT_COPY.pick) as HTMLInputElement;
  const files = ['a.png', 'b.png', 'c.png', 'd.png'].map((name) => new File([new Uint8Array(1)], name, { type: 'image/png' }));
  fireEvent.change(input, { target: { files } });
  const rows = await screen.findAllByRole('listitem', { name: /a\.png|b\.png|c\.png/u });
  expect(decode).toHaveBeenCalledTimes(3);
  expect(people.checked).toBe(3);
  expect(rows.length).toBeGreaterThan(0);
  expect(document.querySelectorAll('[data-try-step]').length).toBeGreaterThanOrEqual(automation().steps.length);
});
