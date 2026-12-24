// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { SavedLookThumbnail } from './SavedLookThumbnail';
const DRAWN = 'data:image/png;base64,BBBB';
const draw = vi.hoisted(() => vi.fn());
vi.mock('./project-methods-lazy/projectMethodLookThumbnail', () => ({ renderLookThumbnail: draw }));

const version = (contentDigest: string) => ({ contentDigest, definition: { schema: 'general-image-method-v6',
  artifact: { targetProfile: { background: '#f2f2f2' } } } }) as unknown as GeneralImageMethodVersion;
const tile = () => document.querySelector<HTMLElement>('[data-saved-look-thumbnail]')!;

beforeEach(() => { draw.mockReset(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('never loads a remote address stored as a preview', async () => {
  draw.mockResolvedValue(DRAWN);
  render(<SavedLookThumbnail src="https://example.invalid/look.png" version={version('a')} />);
  expect(tile().querySelector('img')).toBeNull();
  await waitFor(() => expect(tile().querySelector('img')?.getAttribute('src')).toBe(DRAWN));
});
