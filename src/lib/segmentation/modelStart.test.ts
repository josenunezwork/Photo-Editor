import { afterEach, expect, it, vi } from 'vitest';
import { asLoadFailure, modelStartError, needsConnection } from './modelStart';

afterEach(() => { vi.unstubAllGlobals(); });

const IMPORT_FAILED = new TypeError('Failed to fetch dynamically imported module: http://localhost/segmentation-lazy/LocalSegmentationSelectionHost-x.js');

it('calls a page chunk that could not load offline only when the server cannot be reached, asking about that file', async () => {
  const fetch = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
  vi.stubGlobal('fetch', fetch);
  expect(needsConnection(await asLoadFailure(IMPORT_FAILED))).toBe(true);
  expect(fetch).toHaveBeenCalledWith('http://localhost/segmentation-lazy/LocalSegmentationSelectionHost-x.js', expect.objectContaining({ method: 'HEAD' }));
});

it('does not ask an online device for a connection when the chunk is missing or damaged', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
  const missing = await asLoadFailure(IMPORT_FAILED);
  expect(needsConnection(missing)).toBe(false);
  expect(missing.message).toContain('(failed)');
  expect(missing.message).toContain('(HTTP 404)');
});

it('asks about the app\'s own address when the error names no file, and keeps an error that already says how a start ended', async () => {
  const fetch = vi.fn(async () => new Response(null));
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('location', { href: 'http://localhost/app/index.html' });
  expect(needsConnection(await asLoadFailure(new Error('no file named')))).toBe(false);
  expect(fetch).toHaveBeenCalledWith('http://localhost/app/', expect.objectContaining({ method: 'HEAD' }));
  const offline = modelStartError('offline', 'x');
  expect(await asLoadFailure(offline)).toBe(offline);
});
