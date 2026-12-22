// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { projectAskFixHeadKey, rememberProjectAskFixNote, resetProjectAskFixNotes } from '@/lib/library/projectAskFixNote';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { takeProjectMethodReview } from '@/ui/projects/projectMethodsRequest';
import { AskProjectArrival, useAskProjectArrival } from './AskProjectArrival';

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
