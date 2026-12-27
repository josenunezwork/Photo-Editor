import { beforeEach, expect, it, vi } from 'vitest';

const client = vi.hoisted(() => ({ canFillLarge: vi.fn(), openLargeFill: vi.fn(), drawLargeFill: vi.fn(), behindHole: vi.fn() }));
vi.mock('@/ui/canvas/segmentation-lazy/largeFillClient', () => client);
vi.mock('@/ui/canvas/segmentation-lazy/promptSegmentationClient', () => ({ promptSegmentationClient: () => ({ behindHole: client.behindHole }) }));

const { signal } = new AbortController(), view = () => new Uint8Array(16);
let shown: import('@/lib/shell/modelQuestion').ModelQuestion | null;

/** The page anew: what it holds for the visit is gone, what the browser stored is not. */
async function visit() {
  vi.resetModules();
  const [idea, choice, finder] = await Promise.all([import('./fillIdea'), import('@/lib/segmentation/largeFillChoice'), import('@/lib/segmentation/objectModelChoice')]);
  return { ...idea, ...choice, ...finder };
}
vi.mock('@/lib/shell/modelQuestion', () => ({ askForModel: (next: typeof shown) => { shown = next; }, useModelQuestion: () => shown }));

beforeEach(() => {
  localStorage.clear();
  shown = null;
  vi.stubGlobal('navigator', { gpu: {} });
  client.canFillLarge.mockReset().mockResolvedValue(true);
  client.openLargeFill.mockReset().mockResolvedValue(null);
  client.drawLargeFill.mockReset().mockResolvedValue(new Uint8ClampedArray(16));
  client.behindHole.mockReset().mockResolvedValue({ ok: false, reason: 'not-allowed' });
});

it('downloads the large model only after the press on Download', async () => {
  const { answerFillView, fillsLarge, largeFillYes } = await visit(), answer = answerFillView({ kind: 'view', view: view() }, 'ask', signal);
  await vi.waitFor(() => { expect(shown).toMatchObject({ model: 'large-fill', stage: 'ask' }); });
  expect(client.openLargeFill).not.toHaveBeenCalled();
  // The card records the yes (ModelQuestionCard.tsx).
  largeFillYes.remember();
  shown!.onDownload();
  expect(await answer).toEqual({ kind: 'idea', picture: null, goesLarge: true });
  expect(client.openLargeFill).toHaveBeenCalledTimes(1);
  expect(fillsLarge()).toBe(true);
});

it('fills as before after a Not Now, and does not ask for it on the next visit either', async () => {
  const first = await visit(), answer = first.answerFillView({ kind: 'view', view: view() }, 'ask', signal);
  await vi.waitFor(() => { expect(shown).not.toBeNull(); });
  shown!.onStop();
  expect(await answer).toEqual({ kind: 'idea', picture: null });
  const second = await visit();
  shown = null;
  expect(await second.answerFillView({ kind: 'view', view: view() }, 'ask', signal)).toEqual({ kind: 'idea', picture: null });
  expect(shown).toBeNull();
  expect(client.openLargeFill).not.toHaveBeenCalled();
});

it('asks nothing more when the large model does not start after the download', async () => {
  client.openLargeFill.mockResolvedValue('graphics');
  const { answerFillView, fillsLarge, largeFillYes } = await visit(), answer = answerFillView({ kind: 'view', view: view() }, 'ask', signal);
  await vi.waitFor(() => { expect(shown).not.toBeNull(); });
  const { onDownload } = shown!;
  shown = null;
  largeFillYes.remember();
  onDownload();
  expect(await answer).toEqual({ kind: 'idea', picture: null });
  expect(fillsLarge()).toBe(false);
  expect(shown).toBeNull();
});

it('never asks or downloads where nobody waits', async () => {
  const { answerFillView, largeFillYes } = await visit();
  await answerFillView({ kind: 'view', view: view() }, 'if-here', signal);
  expect(shown).toBeNull();
  largeFillYes.remember();
  await answerFillView({ kind: 'view', view: view(), isLarge: true }, 'if-here', signal);
  expect(client.openLargeFill).toHaveBeenCalledExactlyOnceWith(false, expect.anything(), expect.anything());
});

it('goes on without it once the graphics card failed', async () => {
  const { answerFillView, fillsLarge, largeFillYes } = await visit();
  largeFillYes.remember();
  client.drawLargeFill.mockResolvedValue('graphics');
  expect(await answerFillView({ kind: 'view', view: view(), isLarge: true }, 'ask', signal)).toEqual({ kind: 'idea', picture: null });
  expect(fillsLarge()).toBe(false);
  expect(shown).toBeNull();
});

it('asks for only one of the two 200 MB downloads in a visit', async () => {
  const first = await visit();
  expect(first.claimCutoutFinderPrompt('menu')).toBe(true);
  const answer = first.answerFillView({ kind: 'view', view: view() }, 'ask', signal);
  // The small model's question still may come.
  await vi.waitFor(() => { expect(shown).toMatchObject({ model: 'fill' }); });
  shown!.onStop();
  await answer;
  localStorage.clear();
  const second = await visit();
  shown = null;
  void second.answerFillView({ kind: 'view', view: view() }, 'ask', signal);
  await vi.waitFor(() => { expect(shown).toMatchObject({ model: 'large-fill', stage: 'ask' }); });
  expect(second.claimCutoutFinderPrompt('ask')).toBe(false);
});
