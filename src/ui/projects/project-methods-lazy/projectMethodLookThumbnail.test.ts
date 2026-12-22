// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import * as runner from '@/lib/automation/generalImage/methodLocalRunner';
import { handBuiltMethodVersion } from './projectMethodHandBuilt';
import { renderLookThumbnail } from './projectMethodLookThumbnail';
import * as thumb from './projectMethodPreviewThumb';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const look = (over: Partial<Parameters<typeof handBuiltMethodVersion>[0]> = {}) => handBuiltMethodVersion({
  name: 'Studio', request: 'Studio', margin: 0.1, background: '#ffffff', shadow: 'keep', size: { width: 1200, height: 1200 }, ...over });
const cornerOf = (rgba: Uint8Array) => [...rgba.subarray(0, 3)];

it.each([
  ['white', { background: '#ffffff' }, [255, 255, 255]],
  ['black', { background: '#000000', shadow: 'remove' as const }, [0, 0, 0]],
  ['the sample\'s own backdrop', { background: '#f6f6f6' }, [246, 246, 246]],
  ['the sample\'s own color', { background: '#c87440' }, [200, 116, 64]],
  ['smallest margin', { margin: 0.05 }, [255, 255, 255]],
  ['widest margin', { margin: 0.45 }, [255, 255, 255]],
  ['portrait', { size: { width: 1600, height: 2000 } }, [255, 255, 255]],
  ['very wide', { size: { width: 8000, height: 400 } }, [255, 255, 255]],
  ['very tall and widest margin', { margin: 0.45, size: { width: 400, height: 8000 } }, [255, 255, 255]],
  ['tiny', { size: { width: 32, height: 32 } }, [255, 255, 255]],
  ['very large', { size: { width: 6000, height: 6000 } }, [255, 255, 255]],
])('draws a look with %s', async (_name, over, corner) => {
  const encode = vi.spyOn(thumb, 'rgbaPreviewDataUrl');
  const url = await renderLookThumbnail(await look(over));
  expect(url).toMatch(/^data:image\/png;base64,/);
  const pixels = encode.mock.calls[0]![0]!;
  expect(cornerOf(pixels.rgba)).toEqual(corner);
  // The product is there: a thumbnail of nothing but background is still a blank thumbnail.
  let product = 0;
  for (let i = 0; i < pixels.rgba.length; i += 4) if (Math.abs(pixels.rgba[i]! - corner[0]!) + Math.abs(pixels.rgba[i + 2]! - corner[2]!) > 40) product++;
  expect(product).toBeGreaterThan(20);
});

it('draws a look saved with older steps, uses the saved margin, and sends nothing', async () => {
  const fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  const current = await look();
  if (current.definition.schema !== 'general-image-method-v6') throw new Error('Expected a recipe look');
  const stale = { ...current, contentDigest: 'b'.repeat(64), definition: { ...current.definition, artifact: { ...current.definition.artifact, capabilityRevision: 'older' } } } as typeof current;
  const wide = await renderLookThumbnail(stale, { margin: 0.4 });
  expect(wide).toMatch(/^data:image\/png/);
  expect(await renderLookThumbnail(stale)).not.toBe(wide);
  expect(fetchSpy).not.toHaveBeenCalled();
});

it('renders a look once, and tries again after a failure', async () => {
  const run = vi.spyOn(runner, 'runLocalMethod').mockRejectedValueOnce(new Error('out of memory'));
  const version = await look({ background: '#123456' });
  expect(await renderLookThumbnail(version)).toBeNull();
  const first = await renderLookThumbnail(version);
  expect(first).toMatch(/^data:image\/png/);
  expect(await renderLookThumbnail(version)).toBe(first);
  expect(run).toHaveBeenCalledTimes(2);
});
