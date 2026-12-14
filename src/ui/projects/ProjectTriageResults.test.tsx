// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ProjectTriageResults } from './ProjectTriageResults';
import { useProjectTriageStore } from '@/state/projectTriageStore';
import { PHOTO_TRIAGE_COPY } from '@/lib/library/projectPhotoTriage';

const actions = vi.hoisted(() => ({ clearProjectTriage: vi.fn(), flagProjectTriage: vi.fn() }));
vi.mock('./projectTriageActions', () => actions);
afterEach(() => { cleanup(); useProjectTriageStore.setState({ view: null }); vi.clearAllMocks(); });
it('shows worker progress without changing any flags and exposes Clear to cancel', () => {
  useProjectTriageStore.setState({ view: { projectId: 'p', createdAt: 1, token: {}, phase: 'measuring', done: 4, total: 15,
    result: null, offer: null, undo: null, message: null, busy: false } });
  render(<ProjectTriageResults projectId="p" createdAt={1} documents={[]} onSelect={vi.fn()} disabled={false} />);
  expect(screen.getByRole('status').textContent).toBe(PHOTO_TRIAGE_COPY.running(4, 15));
  expect(actions.flagProjectTriage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: PHOTO_TRIAGE_COPY.clear }));
  expect(actions.clearProjectTriage).toHaveBeenCalledOnce();
});
it('does not render a review for a recreated project with the same id', () => {
  useProjectTriageStore.setState({ view: { projectId: 'p', createdAt: 1, token: {}, phase: 'measuring', done: 4, total: 15,
    result: null, offer: null, undo: null, message: null, busy: false } });
  const rendered = render(<ProjectTriageResults projectId="p" createdAt={2} documents={[]} onSelect={vi.fn()} disabled={false} />);
  expect(rendered.container.textContent).toBe('');
});
const doc = { id: 'a' } as never;
const reviewed = (undo: unknown) => {
  useProjectTriageStore.setState({ view: { projectId: 'p', createdAt: 1, token: {}, phase: 'done', done: 1, total: 1,
    result: { photos: [{ id: 'a' }], summary: 'One photo.', flag: 'reject' }, offer: null, undo, message: null, busy: false } as never });
  render(<ProjectTriageResults projectId="p" createdAt={1} documents={[doc]} onSelect={vi.fn()} disabled={false} />);
};
it('before flagging, Clear reads as Clear and Flag these is offered', () => {
  reviewed(null);
  expect(screen.getByRole('button', { name: PHOTO_TRIAGE_COPY.clear })).toBeTruthy();
  expect(screen.getByRole('button', { name: PHOTO_TRIAGE_COPY.flag })).toBeTruthy();
  expect(screen.queryByRole('button', { name: PHOTO_TRIAGE_COPY.undo })).toBeNull();
});
it('after flagging, Clear states that flags stay, Undo flags remains and Flag these is gone', () => {
  reviewed({ any: 'undo' });
  expect(screen.getByRole('button', { name: 'Keep flags and close' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: PHOTO_TRIAGE_COPY.clear })).toBeNull();
  expect(screen.getByRole('button', { name: PHOTO_TRIAGE_COPY.undo })).toBeTruthy();
  expect(screen.queryByRole('button', { name: PHOTO_TRIAGE_COPY.flag })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Keep flags and close' }));
  expect(actions.clearProjectTriage).toHaveBeenCalledOnce();
});
