// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GHOST, SECONDARY } from '@/ui/projects/projectButtonStyles';
import { KEPT_FILES_WAIT_MS, type KeptFilesFolder } from './keptFiles';
import { keptFilePort } from './keptFileRecords';
import { KEPT_FILES_COPY as COPY } from './keptFilesCopy';
import { KeptFilesLine } from './KeptFilesLine';

const host = vi.hoisted(() => ({ reveal: null as null | ReturnType<typeof vi.fn> }));
vi.mock('@/lib/platform/host/platformHost', () => ({
  getPlatformHost: () => ({ folders: host.reveal ? { reveal: host.reveal } : null }),
}));

const project = { id: 'project-1', createdAt: 1, documents: [] };
const ids = (n: number) => Array.from({ length: n }, (_, index) => `photo-${index}`);
const folder: KeptFilesFolder = { output: 'GIMPshop output', state: 'watching', willSave: new Set(ids(13)), grantId: 'grant-1' };
const write = (n: number) => {
  const port = keptFilePort(project);
  for (let index = 0; index < n; index += 1) {
    port({ path: `mug-${index}.jpg`, documentId: `photo-${index}`, output: `GIMPshop output/mug-${index}.png` });
  }
};
const line = (props: Partial<Parameters<typeof KeptFilesLine>[0]> = {}) => (
  <KeptFilesLine folder={folder} keptIds={ids(13)} onRetry={vi.fn()} project={project} saving undoneIds={[]} {...props} />
);

beforeEach(() => { localStorage.clear(); host.reveal = null; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('KeptFilesLine', () => {
  it('says the exact words for 1 and for 13', () => {
    expect(COPY.keepAndSave(1)).toBe('Keep and Save 1');
    expect(COPY.keepAndSave(13)).toBe('Keep and Save 13');
    expect(COPY.saved(1, 'GIMPshop output')).toBe('1 kept and saved to “GIMPshop output”.');
    expect(COPY.saved(13, 'GIMPshop output')).toBe('13 kept and saved to “GIMPshop output”.');
    expect(COPY.partlySaved(0, 1, 'GIMPshop output')).toBe('0 of 1 saved to “GIMPshop output”. 1 couldn’t be saved.');
    expect(COPY.partlySaved(11, 13, 'GIMPshop output')).toBe('11 of 13 saved to “GIMPshop output”. 2 couldn’t be saved.');
    expect(COPY.stillThere(1, 'GIMPshop output')).toBe('1 file is still in “GIMPshop output”.');
    expect(COPY.stillThere(13, 'GIMPshop output')).toBe('13 files are still in “GIMPshop output”.');
  });

  it('says nothing until every file is reported, then says saved', () => {
    write(12);
    const { rerender } = render(line());
    expect(screen.queryByText(/saved/u)).toBeNull();
    act(() => write(13));
    rerender(line());
    expect(screen.getByText('13 kept and saved to “GIMPshop output”.')).toBeTruthy();
  });

  it('says 11 of 13 only after the quiet wait, with Try Again', () => {
    vi.useFakeTimers();
    write(11);
    const onRetry = vi.fn();
    render(line({ onRetry }));
    act(() => { vi.advanceTimersByTime(KEPT_FILES_WAIT_MS - 1); });
    expect(screen.queryByText(/of 13/u)).toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.getByText('11 of 13 saved to “GIMPshop output”. 2 couldn’t be saved.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.tryAgain }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('after Undo says the files are still there, and Show lists their names', () => {
    write(13);
    render(line({ undoneIds: ids(13) }));
    expect(screen.getByText('13 files are still in “GIMPshop output”.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.show }));
    const list = screen.getByRole('list', { name: COPY.filesIn('GIMPshop output') });
    expect([...list.querySelectorAll('li')].map(item => item.textContent)).toEqual(ids(13).map((_, index) => `mug-${index}.png`));
    expect(screen.queryByRole('button', { name: COPY.showInFinder })).toBeNull();
  });

  it('offers Show in Finder only when the shell can reveal, with the path the folder reported', () => {
    host.reveal = vi.fn(async () => ({ ok: true, value: undefined }));
    write(13);
    render(line({ undoneIds: ids(13) }));
    fireEvent.click(screen.getByRole('button', { name: COPY.showInFinder }));
    expect(host.reveal).toHaveBeenCalledWith({ grantId: 'grant-1', path: 'GIMPshop output/mug-0.png' });
  });

  it('Show reads Hide while the list is open, and names the list only while it is there', () => {
    write(13);
    render(line({ undoneIds: ids(13) }));
    const show = screen.getByRole('button', { name: COPY.show });
    expect(show.getAttribute('aria-expanded')).toBe('false');
    expect(show.hasAttribute('aria-controls')).toBe(false);
    fireEvent.click(show);
    const hide = screen.getByRole('button', { name: COPY.hide });
    expect(hide).toBe(show);
    expect(hide.textContent).toBe('Hide');
    expect(hide.getAttribute('aria-expanded')).toBe('true');
    expect(hide.getAttribute('aria-controls')).toBe(screen.getByRole('list').id);
    // The wider word is reserved, so the swap does not move the buttons beside it.
    expect(hide.querySelector('[data-reserve]')?.getAttribute('data-reserve')).toBe(COPY.show);
    fireEvent.click(hide);
    expect(show.textContent).toBe('Show');
    expect(show.getAttribute('aria-expanded')).toBe('false');
    expect(show.hasAttribute('aria-controls')).toBe(false);
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('orders the buttons by weight: Try Again leads when files are missing, Undo comes last', () => {
    vi.useFakeTimers();
    host.reveal = vi.fn(async () => ({ ok: true, value: undefined }));
    write(11);
    const partly = render(line());
    act(() => { vi.advanceTimersByTime(KEPT_FILES_WAIT_MS); });
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual([COPY.tryAgain, COPY.show, COPY.showInFinder]);
    expect(screen.getByRole('button', { name: COPY.tryAgain }).className).toBe(SECONDARY);
    partly.unmount();
    act(() => write(13));
    const onUndo = vi.fn();
    render(line({ onUndo }));
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual([COPY.show, COPY.showInFinder, COPY.undo]);
    for (const button of screen.getAllByRole('button')) expect(button.className).toBe(GHOST);
    fireEvent.click(screen.getByRole('button', { name: COPY.undo }));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it('shows nothing after a plain Keep', () => {
    vi.useFakeTimers();
    const { container } = render(line({ saving: false }));
    act(() => { vi.advanceTimersByTime(KEPT_FILES_WAIT_MS); });
    expect(container.textContent).toBe('');
  });

  it('uses no word the person should never see', () => {
    const words = Object.values(COPY).map(entry => (typeof entry === 'function' ? (entry as (...args: unknown[]) => string)(2, 13, 'Out') : entry))
      .join(' ').toLowerCase();
    expect(words).toContain('saved');
    for (const word of ['kind', 'rule', 'taught', 'learned', 'proof', 'proven', 'held', 'brief', 'delivery', 'step', 'tool',
      'computed', 'generated', 'free', 'confidence', '%', 'shelf', 'stale', 'check']) {
      expect(words).not.toMatch(new RegExp(`\\b${word}`, 'u'));
    }
  });
});
