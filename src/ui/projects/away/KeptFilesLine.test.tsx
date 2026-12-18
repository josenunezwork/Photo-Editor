// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KEPT_FILES_WAIT_MS, keptFilePort, type KeptFilesFolder } from './keptFiles';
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
