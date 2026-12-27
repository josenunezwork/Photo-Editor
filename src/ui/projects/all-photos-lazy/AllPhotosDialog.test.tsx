// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef } from '@/lib/library/types';
import { closeAllPhotos, useGiveEditStore } from '@/state/giveEditStore';
import { useLibraryStore } from '@/state/libraryStore';
import { SHOP_READY_RUNNING_REFUSAL, writeProjectShopReady } from '@/ui/projects/shop-ready-lazy/shopReadyRunState';
import { AllPhotosDialog } from './AllPhotosDialog';
import type { PhotoAnswer } from './allPhotosSearch';

const { dispose, look } = vi.hoisted(() => ({ dispose: vi.fn(), look: vi.fn() }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => null }));
vi.mock('./allPhotosSearch', () => ({ searchAllPhotos: () => ({ dispose, look }), watchForRest: () => ({ rest: async () => undefined, stop: vi.fn() }) }));

const library = useLibraryStore.getState();
const photo = (id: string): LibraryDocumentRef => ({ id, title: `${id} photo`, width: 2, height: 2, layerCount: 1, addedAt: 1,
  thumbnail: null, source: { kind: 'snapshot', tileDocumentId: `tiles-${id}`, fidelity: 'editable' }, revisionAtAdd: 0 });
afterEach(() => { cleanup(); closeAllPhotos(); writeProjectShopReady('p', null); useLibraryStore.setState(library, true); });

it('opens no other photo once Cancel has closed it', async () => {
  let answer: (found: PhotoAnswer) => void = () => undefined;
  look.mockImplementation(() => new Promise<PhotoAnswer>((resolve) => { answer = resolve; }));
  useLibraryStore.setState({ projects: [{ id: 'p', name: 'Set', createdAt: 1, updatedAt: 1, documents: ['a', 'b', 'c'].map(photo) }] });
  render(<AllPhotosDialog />);
  act(() => useGiveEditStore.setState({ allPhotos: { projectId: 'p', photoId: 'a', frame: { width: 2, height: 2, rgba: new Uint8Array(16) },
    mark: { width: 2, height: 2, mask: new Float32Array(4).fill(1) }, ask: { outlinePath: () => '' } as never } }));
  await waitFor(() => expect(look).toHaveBeenCalledOnce());
  expect(dispose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(dispose).toHaveBeenCalledOnce();
  await act(async () => { answer({ thing: null }); });
  expect(look).toHaveBeenCalledOnce();
});

it('refuses to start while Make Shop-Ready is still running for the project', async () => {
  look.mockImplementation(() => new Promise<PhotoAnswer>(() => undefined));
  const project = { id: 'p', name: 'Set', createdAt: 1, updatedAt: 1, documents: ['a', 'b'].map(photo) };
  useLibraryStore.setState({ projects: [project] });
  writeProjectShopReady('p', {
    project, refs: project.documents, skipped: 0,
    progress: { done: 0, total: 2, phase: 'measuring' } as never,
    outcome: null, endedAway: false, stopping: false, controller: new AbortController(),
  });
  render(<AllPhotosDialog />);
  act(() => useGiveEditStore.setState({ allPhotos: { projectId: 'p', photoId: 'a', frame: { width: 2, height: 2, rgba: new Uint8Array(16) },
    mark: { width: 2, height: 2, mask: new Float32Array(4).fill(1) }, ask: { outlinePath: () => '' } as never } }));
  const submit = await screen.findByRole('button', { name: /Recolor/u });
  expect(submit.getAttribute('aria-disabled')).toBe('true');
  expect(submit.getAttribute('title')).toBe(SHOP_READY_RUNNING_REFUSAL);
});
