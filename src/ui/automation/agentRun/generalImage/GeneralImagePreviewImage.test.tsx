// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { GeneralImagePreview } from '@/lib/automation/generalImage/types';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GeneralImagePreviewImage } from './GeneralImagePreviewImage';

const pending = vi.hoisted(() => ({ resolve: [] as ((preview: GeneralImagePreview) => void)[] }));
vi.mock('@/lib/automation/generalImage/pixels', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/generalImage/pixels')>(),
  createGeneralImagePreview: vi.fn(() => new Promise<GeneralImagePreview>(resolve => pending.resolve.push(resolve))),
}));
afterEach(() => { cleanup(); pending.resolve.length = 0; });

it('hides a loaded previous identity immediately and ignores late obsolete preview completion', async () => {
  const pixels = encodeGeneralImagePixels(1, 1, Uint8Array.from([1, 2, 3, 1]))!;
  const view = render(<GeneralImagePreviewImage pixels={pixels} assetId="old" role="candidate" />);
  const preview = (assetId: string): GeneralImagePreview => ({ assetId, role: 'candidate', width: 1, height: 1, dataUrl: `data:image/png;base64,${assetId}` });
  await act(async () => { pending.resolve[0]!(preview('old')); });
  expect(document.querySelector('img')?.getAttribute('src')).toContain('old');
  view.rerender(<GeneralImagePreviewImage pixels={pixels} assetId="new" role="candidate" />);
  expect(document.querySelector('img')).toBeNull();
  view.rerender(<GeneralImagePreviewImage pixels={pixels} assetId="latest" role="candidate" />);
  await act(async () => { pending.resolve[1]!(preview('new')); });
  expect(document.querySelector('img')).toBeNull();
  await act(async () => { pending.resolve[2]!(preview('latest')); });
  expect(document.querySelector('img')?.getAttribute('src')).toContain('latest');
});
