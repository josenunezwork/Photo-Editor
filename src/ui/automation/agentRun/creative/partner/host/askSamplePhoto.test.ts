import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SAMPLE_OPEN_FAILED } from '@/ui/canvas/editorActionErrorCopy';
import { openAskSamplePhoto } from './askSamplePhoto';

const openFileByMode = vi.fn(async () => ({ opened: true }));
const showToast = vi.fn();
const actions = { openFileByMode, showToast };

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => new Blob(['sample']) }))); });
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

it('opens the plain sample photo as a file and says nothing', async () => {
  await openAskSamplePhoto(() => actions);
  expect(fetch).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('sample-citrus.jpg'));
  expect(openFileByMode).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'Citrus still life.jpg', type: 'image/jpeg' }), 'open');
  expect(showToast).not.toHaveBeenCalled();
});

it('opens one tab for a double press, and works again afterwards', async () => {
  await Promise.all([openAskSamplePhoto(() => actions), openAskSamplePhoto(() => actions)]);
  expect(openFileByMode).toHaveBeenCalledOnce();
  await openAskSamplePhoto(() => actions);
  expect(openFileByMode).toHaveBeenCalledTimes(2);
});

it('says so when the sample cannot be read, and can be tried again', async () => {
  vi.mocked(fetch).mockResolvedValueOnce({ ok: false } as Response);
  await openAskSamplePhoto(() => actions);
  expect(openFileByMode).not.toHaveBeenCalled();
  expect(showToast).toHaveBeenCalledExactlyOnceWith(SAMPLE_OPEN_FAILED, 'error');
  await openAskSamplePhoto(() => actions);
  expect(openFileByMode).toHaveBeenCalledOnce();
});
