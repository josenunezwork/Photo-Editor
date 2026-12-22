// @vitest-environment jsdom
// Pick and Reject read apart before either is pressed: a tick and a cross, never two grey flags.
import { IDBFactory } from 'fake-indexeddb';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { saveProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { CullMode } from './CullMode';

vi.mock('@/lib/library/projectDocuments', () => ({ loadProjectDocumentComposite: vi.fn(async () => null) }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useOptionalCanvasActions: () => null }));
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: () => undefined, configurable: true });

const initial = useLibraryStore.getState();
beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); useLibraryStore.setState(initial); });

async function open(): Promise<void> {
  const ids = ['a', 'b'];
  const doc = (id: string): LibraryDocumentRef => ({ id, title: `Photo ${id}`, width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'handle', handle: { kind: 'file', name: `${id}.jpg` } as FileSystemFileHandle } });
  const project = await saveProject({ id: 'flag-icons', name: 'Flags', createdAt: 1, updatedAt: 1, documents: ids.map(doc) });
  useLibraryStore.setState({ hydrated: true, projects: [project], cullRequest: { source: 'library', projectId: 'flag-icons', initialIndex: 0, documentIds: ids } });
  await act(async () => { render(<CullMode />); });
}

const iconOf = (button: HTMLElement) => button.querySelector('svg');

it('dims rejects in the filmstrip but not the photo on screen, and turns a mouse wheel into sideways scrolling', async () => {
  await open();
  const picture = (id: string) => document.querySelector(`[data-cull-film-item="${id}"] > span`)!.className;
  fireEvent.click(screen.getByRole('button', { name: 'Flag as reject' }));
  await act(async () => { await Promise.resolve(); });
  expect(picture('a')).toContain('opacity-40');
  expect(picture('b')).not.toContain('opacity-40');
  fireEvent.keyDown(window, { key: 'ArrowLeft' });
  expect(picture('a')).not.toContain('opacity-40');

  const film = document.querySelector<HTMLElement>('[data-cull-film]')!;
  fireEvent.wheel(film, { deltaY: 120 });
  expect(film.scrollLeft).toBe(120);
  // A trackpad already scrolls sideways by itself.
  fireEvent.wheel(film, { deltaX: 40, deltaY: 4 });
  expect(film.scrollLeft).toBe(120);
});

it('draws Pick as a tick and Reject as a cross, with no fill class, and keeps the star the same size', async () => {
  await open();
  const pick = screen.getByRole('button', { name: 'Flag as pick' });
  const reject = screen.getByRole('button', { name: 'Flag as reject' });
  expect(iconOf(pick)!.getAttribute('class')).toContain('lucide-check');
  expect(iconOf(reject)!.getAttribute('class')).toContain('lucide-x');
  expect(iconOf(pick)!.getAttribute('class')).not.toBe(iconOf(reject)!.getAttribute('class'));

  // Setting a flag moves on, so step back to see it on its photo.
  fireEvent.click(pick);
  await act(async () => { await Promise.resolve(); });
  fireEvent.keyDown(window, { key: 'ArrowLeft' });
  expect(iconOf(pick)!.getAttribute('class')).toContain('text-accent');
  expect(iconOf(pick)!.getAttribute('class')).not.toContain('fill-');

  fireEvent.click(reject);
  await act(async () => { await Promise.resolve(); });
  fireEvent.keyDown(window, { key: 'ArrowLeft' });
  expect(iconOf(reject)!.getAttribute('class')).toContain('text-danger');
  expect(iconOf(reject)!.getAttribute('class')).not.toContain('fill-');

  // The strip wears the grid's flag circle and a short rating, not a word pill and a row of stars.
  fireEvent.click(document.querySelector('[data-cull-rating-star="4"]')!);
  const thumb = document.querySelector('[data-cull-film-item="a"]')!;
  expect(thumb.querySelector('[data-project-doc-flag-badge="reject"]')).not.toBeNull();
  expect(thumb.querySelector('.numeric')?.textContent).toBe('4★');
  expect(thumb.getAttribute('aria-label')).toBe('Cull “Photo a”. Rated 4 stars. Flagged as reject.');

  const star = document.querySelector('[data-cull-rating-star="1"] svg')!;
  expect(star.getAttribute('class')).toContain('h-3.5 w-3.5');
});
