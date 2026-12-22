// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ProjectTriageResults } from './ProjectTriageResults';
import { useProjectTriageStore } from '@/state/projectTriageStore';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { recordedWrite, retireProjectChange } from '@/state/projectChangeOrder';
import { PHOTO_TRIAGE_COPY } from '@/lib/library/projectPhotoTriage';

const actions = vi.hoisted(() => ({ clearProjectTriage: vi.fn(), flagProjectTriage: vi.fn(), reviewProjectPhotosAgain: vi.fn(async () => undefined) }));
vi.mock('./projectTriageActions', () => actions);
const page = { onUndo: vi.fn(), onUndoFocusLost: vi.fn() };
afterEach(() => { cleanup(); useProjectTriageStore.setState({ view: null }); vi.clearAllMocks(); });
it('shows worker progress without changing any flags and exposes Clear to cancel', () => {
  useProjectTriageStore.setState({ view: { projectId: 'p', createdAt: 1, token: {}, phase: 'measuring', done: 4, total: 15,
    result: null, offer: null, undo: null, message: null, busy: false } });
  render(<ProjectTriageResults projectId="p" createdAt={1} documents={[]} onSelect={vi.fn()} disabled={false} {...page} />);
  expect(screen.getByRole('status').textContent).toBe(PHOTO_TRIAGE_COPY.running(4, 15));
  const bar = screen.getByRole('progressbar', { name: PHOTO_TRIAGE_COPY.title });
  expect([bar.getAttribute('aria-valuenow'), bar.getAttribute('aria-valuemax')]).toEqual(['4', '15']);
  // A native <progress> would be painted in the browser's own blue.
  expect(document.querySelector('progress')).toBeNull();
  expect(actions.flagProjectTriage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: PHOTO_TRIAGE_COPY.clear }));
  expect(actions.clearProjectTriage).toHaveBeenCalledOnce();
});
it('does not render a review for a recreated project with the same id', () => {
  useProjectTriageStore.setState({ view: { projectId: 'p', createdAt: 1, token: {}, phase: 'measuring', done: 4, total: 15,
    result: null, offer: null, undo: null, message: null, busy: false } });
  const rendered = render(<ProjectTriageResults projectId="p" createdAt={2} documents={[]} onSelect={vi.fn()} disabled={false} {...page} />);
  expect(rendered.container.textContent).toBe('');
});
const doc = { id: 'a' } as never;
const reviewed = (undo: unknown, message: string | null = null, refused: string | null = null) => {
  useProjectTriageStore.setState({ view: { projectId: 'p', createdAt: 1, token: {}, phase: 'done', done: 1, total: 1,
    result: { photos: [{ id: 'a' }], summary: 'One photo.', flag: 'reject' }, offer: null, undo, message, refused, busy: false } as never });
  render(<ProjectTriageResults projectId="p" createdAt={1} documents={[doc]} onSelect={vi.fn()} disabled={false} {...page} />);
};
it('before flagging, Clear reads as Clear and Flag these is offered', () => {
  reviewed(null);
  expect(screen.getByRole('button', { name: PHOTO_TRIAGE_COPY.clear })).toBeTruthy();
  expect(screen.getByRole('button', { name: PHOTO_TRIAGE_COPY.flag })).toBeTruthy();
  expect(screen.queryByRole('button', { name: PHOTO_TRIAGE_COPY.undo })).toBeNull();
});
it('after flagging, Clear states that flags stay, Undo flags remains and Flag these is gone', async () => {
  const saved: ProjectChange = { projectId: 'p', createdAt: 1, field: 'flag', changes: [{ id: 'a', before: null, after: 'reject' }] };
  await recordedWrite('p', async () => null, () => saved);
  reviewed(saved);
  expect(screen.getByRole('button', { name: 'Keep flags and close' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: PHOTO_TRIAGE_COPY.clear })).toBeNull();
  expect(screen.getByRole('button', { name: PHOTO_TRIAGE_COPY.undo })).toBeTruthy();
  expect(screen.queryByRole('button', { name: PHOTO_TRIAGE_COPY.flag })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: PHOTO_TRIAGE_COPY.undo }));
  expect(page.onUndo).toHaveBeenCalledWith(saved);
  fireEvent.click(screen.getByRole('button', { name: 'Keep flags and close' }));
  expect(actions.clearProjectTriage).toHaveBeenCalledOnce();
});
it('keeps saying the flags are saved, without Undo or Flag these, once the change is too old to undo', () => {
  reviewed({ projectId: 'p', createdAt: 1, field: 'flag', changes: [{ id: 'a', before: null, after: 'reject' }] }, PHOTO_TRIAGE_COPY.flagsSaved);
  expect(screen.getByText(PHOTO_TRIAGE_COPY.flagsSaved)).toBeTruthy();
  expect(screen.queryByRole('button', { name: PHOTO_TRIAGE_COPY.undo })).toBeNull();
  expect(screen.queryByRole('button', { name: PHOTO_TRIAGE_COPY.flag })).toBeNull();
});
it('drops the saved message and offers Flag these once the flags were undone', () => {
  const saved: ProjectChange = { projectId: 'p', createdAt: 1, field: 'flag', changes: [{ id: 'a', before: null, after: 'reject' }] };
  retireProjectChange(saved);
  reviewed(saved, PHOTO_TRIAGE_COPY.flagsSaved);
  expect(screen.queryByText(PHOTO_TRIAGE_COPY.flagsSaved)).toBeNull();
  expect(screen.getByRole('button', { name: PHOTO_TRIAGE_COPY.flag })).toBeTruthy();
});
it.each([
  ['changed', PHOTO_TRIAGE_COPY.flagFailed, false, true],
  ['unread', PHOTO_TRIAGE_COPY.flagUnread, true, true],
  ['unsaved', PHOTO_TRIAGE_COPY.flagUnsaved, true, false],
])('after flags were refused because %s, says nothing was flagged and offers only what can work', (refused, message, flag, again) => {
  reviewed(null, message, refused);
  expect(screen.getByText(message).textContent).toMatch(/^Nothing was flagged/u);
  expect(screen.queryByRole('button', { name: PHOTO_TRIAGE_COPY.flag }) !== null).toBe(flag);
  const button = screen.queryByRole('button', { name: PHOTO_TRIAGE_COPY.again });
  expect(button !== null).toBe(again);
  if (!button) return;
  fireEvent.click(button);
  expect(actions.reviewProjectPhotosAgain).toHaveBeenCalledOnce();
});
