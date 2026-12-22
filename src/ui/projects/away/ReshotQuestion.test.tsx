// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { PRIMARY, TINTED } from '@/ui/projects/projectButtonStyles';
import { answerReshot, pendingReshots, reshotKey, resetReshotsForTests, type ReshotLibrary } from './reshot';
import { reshotPort, replacePort } from './reshotPorts';
import { RESHOT_COPY as COPY } from './reshotCopy';
import { ReshotQuestion } from './ReshotQuestion';

const PROJECT = 'proj-question';

function photo(id: string, title: string): LibraryDocumentRef {
  return { id, title, width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` } };
}

const documents = [photo('a', 'mug-014'), photo('b', 'mug-015'), photo('c', 'mug-016')];
const project = { id: PROJECT, documents };
const ask = (ids: readonly string[]) => {
  const port = reshotPort(PROJECT, () => true);
  act(() => { for (const id of ids) port({ path: `${id}.jpg`, size: 10, modified: 1, documentId: id }); });
};

beforeEach(() => { localStorage.clear(); resetReshotsForTests(); });
afterEach(cleanup);

it('shows nothing with no question', () => {
  const { container } = render(<ReshotQuestion project={project} recheck={vi.fn()} />);
  expect(container.innerHTML).toBe('');
});

it('one question shows the sentence and two real buttons; an answer rechecks once and hands focus to the page', async () => {
  ask(['a']);
  const recheck = vi.fn();
  const onSettled = vi.fn();
  render(<ReshotQuestion onSettled={onSettled} project={project} recheck={recheck} />);
  expect(screen.getByText(COPY.one('mug-014'))).toBeTruthy();
  expect(screen.getByText(COPY.detail)).toBeTruthy();
  expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual([COPY.replace, COPY.addNew]);
  fireEvent.click(screen.getByRole('button', { name: COPY.addNew }));
  expect(recheck).toHaveBeenCalledTimes(1);
  expect(pendingReshots(PROJECT)).toHaveLength(0);
  await act(async () => { await Promise.resolve(); });
  expect(onSettled).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('region')).toBeNull();
});

it('three questions show the count, a labelled list on request, and Replace All 3', async () => {
  ask(['a', 'b', 'c']);
  const recheck = vi.fn();
  render(<ReshotQuestion project={project} recheck={recheck} />);
  expect(screen.getByText(COPY.several(3))).toBeTruthy();
  expect(screen.queryByRole('list')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.lookAtThem }));
  const list = screen.getByRole('list', { name: COPY.list });
  expect(within(list).getAllByRole('listitem')).toHaveLength(3);
  fireEvent.click(within(list).getByRole('button', { name: COPY.named(COPY.replace, 'mug-015') }));
  expect(recheck).toHaveBeenCalledTimes(1);
  expect(screen.getByText(COPY.several(2))).toBeTruthy();
  await act(async () => { await Promise.resolve(); });
  expect(document.activeElement).toBe(screen.getByRole('region', { name: COPY.region }));
  fireEvent.click(screen.getByRole('button', { name: COPY.replaceAll(2) }));
  expect(recheck).toHaveBeenCalledTimes(2);
  expect(pendingReshots(PROJECT)).toHaveLength(0);
});

// The band above owns the screen's one primary; Replace is the forward action beside it.
it('never draws a primary: Replace and Replace All are tinted, and still record the same answer', () => {
  const primaries = (container: HTMLElement) => [...container.querySelectorAll('*')].filter(element => element.getAttribute('class') === PRIMARY);
  ask(['a']);
  const recheck = vi.fn();
  const one = render(<ReshotQuestion project={project} recheck={recheck} />);
  expect(primaries(one.container)).toEqual([]);
  const replace = screen.getByRole('button', { name: COPY.replace });
  expect(replace.className).toBe(TINTED);
  fireEvent.click(replace);
  expect(recheck).toHaveBeenCalledTimes(1);
  expect(pendingReshots(PROJECT)).toHaveLength(0);
  // The folder's next look at the same file gets the person's answer.
  expect(reshotPort(PROJECT, () => true)({ path: 'a.jpg', size: 10, modified: 1, documentId: 'a' })).toBe('replace');
  one.unmount();

  ask(['b', 'c']);
  const several = render(<ReshotQuestion project={project} recheck={recheck} />);
  fireEvent.click(screen.getByRole('button', { name: COPY.lookAtThem }));
  expect(primaries(several.container)).toEqual([]);
  const replaceAll = screen.getByRole('button', { name: COPY.replaceAll(2) });
  expect(replaceAll.className).toBe(TINTED);
  fireEvent.click(replaceAll);
  expect(recheck).toHaveBeenCalledTimes(2);
  expect(reshotPort(PROJECT, () => true)({ path: 'b.jpg', size: 10, modified: 1, documentId: 'b' })).toBe('replace');
  expect(reshotPort(PROJECT, () => true)({ path: 'c.jpg', size: 10, modified: 1, documentId: 'c' })).toBe('replace');
});

it('Look at Them keeps its words and shows its state with a chevron; the band can show keyboard focus', () => {
  ask(['a', 'b', 'c']);
  render(<ReshotQuestion project={project} recheck={vi.fn()} />);
  const look = screen.getByRole('button', { name: COPY.lookAtThem });
  const chevron = () => look.querySelector('svg')!.getAttribute('class')!.split(/\s+/u);
  expect(look.getAttribute('aria-expanded')).toBe('false');
  expect(chevron()).not.toContain('rotate-180');
  fireEvent.click(look);
  expect(look.textContent).toBe(COPY.lookAtThem);
  expect(look.getAttribute('aria-expanded')).toBe('true');
  expect(chevron()).toContain('rotate-180');
  expect(chevron()).toContain('motion-reduce:transition-none');
  const region = screen.getByRole('region', { name: COPY.region }).className.split(/\s+/u);
  expect(region).toContain('focus-ring');
  expect(region).not.toContain('outline-none');
});

it('a refused replace says why and the question stays', async () => {
  ask(['a']);
  const seen = { path: 'a.jpg', size: 10, modified: 1, documentId: 'a' };
  answerReshot(PROJECT, reshotKey(seen), 'replace', vi.fn());
  expect(reshotPort(PROJECT, () => true)(seen)).toBe('replace');
  const library = {
    loadProject: async () => ({ id: PROJECT, name: 'p', createdAt: 1, updatedAt: 1, documents: [...documents, photo('n', 'mug-014')] }),
    replace: async () => ({ replacedCount: 0, skipped: [{ existingId: 'a', incomingId: 'n', title: 'mug-014', reason: 'open' }], stopped: false, undoReceipt: null }),
    undo: async () => ({ status: 'refused', reason: '' }),
    removePhoto: async () => {},
    refusedWhileOpen: () => true,
  } satisfies ReshotLibrary;
  render(<ReshotQuestion project={project} recheck={vi.fn()} />);
  await act(async () => {
    await replacePort({ id: PROJECT }, async () => ({ kind: 'added', documentId: 'n', head: 'tile-n:1' }), async () => library)('a', new File([], 'a.jpg'));
  });
  expect(screen.getByText(COPY.refusedOpen('mug-014'))).toBeTruthy();
  expect(screen.getByText(COPY.one('mug-014'))).toBeTruthy();
});

function copyStrings(): string[] {
  return Object.values(COPY).map(value => (typeof value === 'function' ? (value as (...args: unknown[]) => string)(3, 'mug-014') : value));
}

it('uses no never-on-screen word', () => {
  const banned = /\b(?:kind|rule|taught|learned|proof|proven|held|brief|delivery|step|tool|computed|generated|free|confidence|shelf|stale|check)\b|%|per ?cent/iu;
  for (const text of copyStrings()) expect(text).not.toMatch(banned);
});

it('no sentence claims the pictures were compared', () => {
  const claim = /compar|match|similar|same (?:picture|photo|image)|identical|detect|recogni|alike/iu;
  for (const text of copyStrings()) expect(text).not.toMatch(claim);
});
