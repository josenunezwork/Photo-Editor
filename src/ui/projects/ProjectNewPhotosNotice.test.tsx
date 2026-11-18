// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodCoverage } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { ProjectNewPhotosNotice } from './ProjectNewPhotosNotice';
import { PROJECT_NEW_PHOTOS_COPY as COPY } from './projectNewPhotosCopy';
import type { SavedProjectMethod } from '@/ui/projects/project-methods-lazy/projectMethodSavedLooks';

const mocks = vi.hoisted(() => ({ hasRows: vi.fn(), saved: vi.fn(), coverage: vi.fn() }));
vi.mock('@/lib/library/libraryDb', () => ({ projectHasImageMethodRows: mocks.hasRows }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodSavedLooks', () => ({ readSavedProjectMethods: mocks.saved }));
vi.mock('./useProjectMethodCoverage', () => ({ useProjectMethodCoverage: mocks.coverage }));

const project: LibraryProject = { id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [] };
const white: SavedProjectMethod = { methodId: 'white', name: 'White Catalogue', versions: [] };
const gray: SavedProjectMethod = { methodId: 'gray', name: 'Gray Catalogue', versions: [] };
const coverage = (newPhotoIds: string[]): ProjectMethodCoverage => ({ kept: 18, prepared: 0, total: 18 + newPhotoIds.length, newPhotoIds });

beforeEach(() => { vi.stubGlobal('crypto', webcrypto); localStorage.clear(); mocks.hasRows.mockResolvedValue(true); });
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); });

it('stays quiet during import, opens the single look for these photos, and remembers dismissal across remounts', async () => {
  mocks.saved.mockResolvedValue({ methods: [white] });
  mocks.coverage.mockReturnValue(new Map([['white', coverage(['b', 'a'])]]));
  const apply = vi.fn();
  const dismiss = vi.fn();
  const notice = (importing = false) => <ProjectNewPhotosNotice importing={importing} onApply={apply} onDismiss={dismiss} project={project} />;
  const { rerender, unmount } = render(notice(true));
  expect(mocks.saved).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: COPY.applyToPhotos(2) })).toBeNull();
  rerender(notice());
  await screen.findByText(COPY.newPhotosNotice(2, white.name));
  fireEvent.click(screen.getByRole('button', { name: COPY.applyToPhotos(2) }));
  expect(apply).toHaveBeenCalledWith({ methodId: white.methodId, photoIds: ['b', 'a'] });
  fireEvent.click(screen.getByRole('button', { name: COPY.dismissNewPhotos }));
  expect(dismiss).toHaveBeenCalledOnce();
  expect(screen.queryByText(COPY.newPhotosNotice(2, white.name))).toBeNull();
  unmount();

  mocks.coverage.mockReturnValue(new Map([['white', coverage(['a', 'b'])]]));
  const again = render(notice());
  await waitFor(() => expect(mocks.coverage).toHaveBeenLastCalledWith(project, [white], true));
  expect(screen.queryByRole('button', { name: COPY.applyToPhotos(2) })).toBeNull();
  again.rerender(notice(true));

  mocks.coverage.mockReturnValue(new Map([['white', coverage(['a', 'b', 'c'])]]));
  again.rerender(notice());
  await screen.findByText(COPY.newPhotosNotice(3, white.name));
});

it('stays quiet without a saved look or uncovered photos and scopes a choice of looks to the shared new photos', async () => {
  mocks.hasRows.mockResolvedValue(false);
  mocks.coverage.mockReturnValue(new Map());
  const apply = vi.fn();
  const notice = (importing = false) => <ProjectNewPhotosNotice importing={importing} onApply={apply} onDismiss={vi.fn()} project={project} />;
  const { rerender, container } = render(notice());
  expect(mocks.hasRows).toHaveBeenCalledWith(project.id);
  expect(mocks.saved).not.toHaveBeenCalled();
  expect(container.querySelector('[data-project-new-photos]')).toBeNull();
  rerender(notice(true));

  mocks.hasRows.mockResolvedValue(true);
  mocks.saved.mockResolvedValue({ methods: [white, gray] });
  mocks.coverage.mockReturnValue(new Map([['white', coverage(['white-only'])], ['gray', coverage([])]]));
  rerender(notice());
  await waitFor(() => expect(mocks.coverage).toHaveBeenLastCalledWith(project, [white, gray], true));
  expect(container.querySelector('[data-project-new-photos]')).toBeNull();

  mocks.coverage.mockReturnValue(new Map([['white', coverage(['fresh', 'white-only'])], ['gray', coverage(['fresh', 'gray-only'])]]));
  rerender(notice());
  await screen.findByText(COPY.newPhotosNotice(1));
  fireEvent.click(screen.getByRole('button', { name: COPY.applyToPhotos(1) }));
  expect(apply).toHaveBeenCalledWith({ photoIds: ['fresh'] });
});
