// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { SavedLookThumbnail } from './SavedLookThumbnail';

const PNG = 'data:image/png;base64,AAAA';
const DRAWN = 'data:image/png;base64,BBBB';
const draw = vi.hoisted(() => vi.fn());
vi.mock('./project-methods-lazy/projectMethodLookThumbnail', () => ({ renderLookThumbnail: draw }));

const version = (contentDigest: string) => ({ contentDigest, definition: { schema: 'general-image-method-v6',
  artifact: { targetProfile: { background: '#f2f2f2' } } } }) as unknown as GeneralImageMethodVersion;
const tile = () => document.querySelector<HTMLElement>('[data-saved-look-thumbnail]')!;

beforeEach(() => { draw.mockReset(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('shows the stored sample result and draws nothing', async () => {
  render(<SavedLookThumbnail src={PNG} version={version('a')} />);
  expect(tile().querySelector('img')?.getAttribute('src')).toBe(PNG);
  await Promise.resolve();
  expect(draw).not.toHaveBeenCalled();
});

it('waits quietly, then shows a drawn preview for a look saved without one', async () => {
  let finish!: (url: string) => void;
  draw.mockReturnValue(new Promise<string>(resolve => { finish = resolve; }));
  render(<SavedLookThumbnail parameters={{ margin: 0.2 }} src={undefined} version={version('a')} />);
  expect(tile().dataset.savedLookThumbnail).toBe('waiting');
  expect(tile().querySelector('.wait-quiet')).not.toBeNull();
  await waitFor(() => expect(draw).toHaveBeenCalledWith(expect.objectContaining({ contentDigest: 'a' }), { margin: 0.2 }));
  finish(DRAWN);
  await waitFor(() => expect(tile().querySelector('img')?.getAttribute('src')).toBe(DRAWN));
  expect(tile().querySelector('[data-wait-block]')).toBeNull();
});

it('never loads a remote address stored as a preview', async () => {
  draw.mockResolvedValue(DRAWN);
  render(<SavedLookThumbnail src="https://example.invalid/look.png" version={version('a')} />);
  expect(tile().querySelector('img')).toBeNull();
  await waitFor(() => expect(tile().querySelector('img')?.getAttribute('src')).toBe(DRAWN));
});

it('drops an earlier version\'s picture, and shows the look\'s background color if drawing fails', async () => {
  draw.mockResolvedValueOnce(DRAWN).mockResolvedValueOnce(null);
  const view = render(<SavedLookThumbnail src={null} version={version('a')} />);
  await waitFor(() => expect(tile().dataset.savedLookThumbnail).toBe('drawn'));
  view.rerender(<SavedLookThumbnail src={null} version={version('b')} />);
  expect(tile().querySelector('img')).toBeNull();
  await waitFor(() => expect(tile().dataset.savedLookThumbnail).toBe('color'));
  expect(tile().querySelector<HTMLElement>('[style]')?.style.backgroundColor).toBe('rgb(242, 242, 242)');
});

it('draws only once the row is near the screen', async () => {
  let report!: (entries: { target: Element; isIntersecting: boolean }[]) => void;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: typeof report) { report = callback; }
    observe() {} unobserve() {} disconnect() {}
  });
  draw.mockResolvedValue(DRAWN);
  render(<SavedLookThumbnail src={null} version={version('a')} />);
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(draw).not.toHaveBeenCalled();
  report([{ target: tile(), isIntersecting: true }]);
  await waitFor(() => expect(draw).toHaveBeenCalledTimes(1));
});
