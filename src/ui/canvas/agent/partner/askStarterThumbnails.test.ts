import { expect, it, vi } from 'vitest';
import type { SubjectBackgroundStatus } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import { renderAskStarterThumbnailsBatchV1, type RenderAskStarterThumbnailsBatchInputV1 } from './askStarterThumbnails';

const pixels = { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(200) };

async function run(status: SubjectBackgroundStatus | null, prepareSubjectCutout: () => Promise<null>) {
  const onLook = vi.fn(), onSubjectStatus = vi.fn();
  await renderAskStarterThumbnailsBatchV1({
    source: { document: { width: 2, height: 2, layers: [], selection: null }, contentKey: 'photo',
      renderer: { createDraftThumbnailSampler: () => ({ width: 2, height: 2, sample: () => pixels, dispose: () => {} }) } },
    starters: [], subjectStarters: [{ text: 'Blur the background' }], prepareSubjectCutout, getSubjectStatus: () => status,
    signal: new AbortController().signal, encodePixels: () => 'data:,', onLook, onSubjectStatus,
  } as unknown as RenderAskStarterThumbnailsBatchInputV1);
  return { onLook, onSubjectStatus };
}

it('takes a background job off the list only when a finished search found no subject', async () => {
  const none = await run('no-subject', async () => null);
  expect(none.onSubjectStatus).toHaveBeenCalledWith('no-subject');
  expect(none.onLook).toHaveBeenCalledWith('Blur the background', null);

  for (const unknown of [await run(null, async () => null), await run('no-subject', async () => { throw new Error('failed'); })]) {
    expect(unknown.onSubjectStatus).toHaveBeenCalledWith('unavailable');
    expect(unknown.onLook).not.toHaveBeenCalled();
  }
});
