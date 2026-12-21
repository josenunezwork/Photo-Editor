// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { projectAskFixHeadKey, rememberProjectAskFixNote, resetProjectAskFixNotes } from '@/lib/library/projectAskFixNote';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { takeProjectMethodReview } from '@/ui/projects/projectMethodsRequest';
import { AskProjectArrival, AskReturnArrow, useAskProjectArrival } from './AskProjectArrival';

const photo = (id: string) => ({ id, title: id, width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `t-${id}` } }) as LibraryDocumentRef;
const P0 = photo('p0');
const P1 = photo('p1');
const note = (jobId?: string) => rememberProjectAskFixNote({ projectId: 'proj', documentRefId: 'p0', kind: 'busy-background', head: projectAskFixHeadKey(P0), jobId });

function Harness({ targets, onLeave }: { targets: readonly LibraryDocumentRef[]; onLeave?: () => void }) {
  const arrival = useAskProjectArrival('proj', targets);
  return arrival ? <AskProjectArrival projectId="proj" arrival={arrival} onLeave={onLeave} /> : null;
}

beforeEach(() => {
  resetProjectAskFixNotes();
  useLibraryStore.setState({ projects: [{ id: 'proj', name: 'P', createdAt: 1, updatedAt: 1, documents: [P0, P1] } as never], hubProjectId: null, hubSection: 'recents' });
  useEditorStore.getState().setHubOpen(false);
  takeProjectMethodReview('proj');
});
afterEach(() => { cleanup(); resetProjectAskFixNotes(); });

it('shows Back to Review and the hold reason for the one photo sent from a run', () => {
  note('run-1');
  const view = render(<Harness targets={[P0]} />);
  const row = view.container.querySelector('[data-ask-project-arrival]')!;
  expect(row.getAttribute('data-ask-project-arrival')).toBe('run-1');
  expect(view.getByRole('button', { name: 'Back to Review' })).toBeTruthy();
  expect(row.querySelector('[data-ask-project-arrival-reason]')?.textContent).toBe('This photo needs you: background is too busy.');
  // The plain phrase shows, never the internal group kind.
  expect(row.textContent).not.toContain('busy-background');
  expect(row.querySelector('svg[data-ask-glyph="return"]')?.getAttribute('aria-hidden')).toBe('true');
});

it('shows no row for a set, for another photo, or for a note that names no run', () => {
  note('run-1');
  expect(render(<Harness targets={[P0, P1]} />).container.querySelector('[data-ask-project-arrival]')).toBeNull();
  cleanup();
  expect(render(<Harness targets={[P1]} />).container.querySelector('[data-ask-project-arrival]')).toBeNull();
  cleanup();
  note(undefined);
  expect(render(<Harness targets={[P0]} />).container.querySelector('[data-ask-project-arrival]')).toBeNull();
});

it('goes once the note ends', () => {
  note('run-1');
  const view = render(<Harness targets={[P0]} />);
  expect(view.container.querySelector('[data-ask-project-arrival]')).not.toBeNull();
  act(() => resetProjectAskFixNotes());
  expect(view.container.querySelector('[data-ask-project-arrival]')).toBeNull();
});

it('Back opens the project hub on that run’s Review and then leaves Ask, writing nothing else', async () => {
  note('run-1');
  const onLeave = vi.fn();
  const view = render(<Harness targets={[P0]} onLeave={onLeave} />);
  await userEvent.click(view.getByRole('button', { name: 'Back to Review' }));
  expect(useEditorStore.getState().hubOpen).toBe(true);
  expect(useLibraryStore.getState().hubSection).toBe('projects');
  expect(useLibraryStore.getState().hubProjectId).toBe('proj');
  expect(takeProjectMethodReview('proj')).toBe('run-1');
  expect(onLeave).toHaveBeenCalledTimes(1);
});

it('stands still under reduced motion: the row and its reason are simply there', () => {
  const matchMedia = vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('matchMedia', matchMedia);
  try {
    note('run-1');
    const view = render(<Harness targets={[P0]} />);
    const row = view.container.querySelector<HTMLElement>('[data-ask-project-arrival]')!;
    expect(row.getAttribute('data-ask-motion')).toBe('still');
    expect(row.style.opacity).toBe('');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('draws the return arrow on the family grid at a true 1.5 px', () => {
  const at14 = render(<AskReturnArrow size={14} />).container.querySelector('svg')!;
  expect(at14.getAttribute('viewBox')).toBe('0 0 16 16');
  expect(Number(at14.getAttribute('stroke-width'))).toBeCloseTo(1.5 * 16 / 14);
  expect([...at14.querySelectorAll('path')].map(path => path.getAttribute('d'))).toEqual(['M4.2 6.2H9.6a3.4 3.4 0 0 1 0 6.8H6.4', 'M6.6 3.8L4.2 6.2L6.6 8.6']);
});
