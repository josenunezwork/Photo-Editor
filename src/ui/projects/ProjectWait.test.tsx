// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { LibraryThumbnailImage } from './LibraryThumbnailImage';
import { ProjectPageWait } from './ProjectWait';
import { PROJECT_GRID_SIZES } from './projectGridViewState';

const thumbnail = vi.hoisted(() => ({ value: { source: null as string | null, pending: true } }));
vi.mock('./useLibraryThumbnailSource', () => ({ useLibraryThumbnail: () => thumbnail.value }));
afterEach(cleanup);

it('the project page waits in the shape of its own photo grid, and only after the quiet stage', () => {
  const { container } = render(<ProjectPageWait />);
  const tiles = container.querySelector<HTMLElement>('[data-project-tiles-wait]');
  // jsdom drops minmax(); the source states the same columns, gap and row height as `data-project-doc-grid`.
  const detail = readFileSync('src/ui/projects/ProjectDetail.tsx', 'utf8');
  expect(detail).toContain('className="relative mt-1.5 grid items-start gap-2"');
  expect(tiles?.className).toBe('wait-quiet mt-1.5 grid items-start gap-2');
  expect((tiles?.firstElementChild?.firstElementChild as HTMLElement).style.height).toBe(`${String(PROJECT_GRID_SIZES[1].height)}px`);
  expect(container.querySelector('.animate-pulse')).toBeNull();
});

it('a stored thumbnail still being read shows a placeholder, and the fallback only when there is none', () => {
  const view = () => <LibraryThumbnailImage fallback={<i data-fallback="true" />} value="thumb" />;
  const { container, rerender } = render(view());
  expect(container.querySelector('.wait-quiet [data-wait-block]')).not.toBeNull();
  expect(container.querySelector('[data-fallback]')).toBeNull();
  thumbnail.value = { source: null, pending: false };
  rerender(view());
  expect(container.querySelector('[data-fallback]')).not.toBeNull();
});
