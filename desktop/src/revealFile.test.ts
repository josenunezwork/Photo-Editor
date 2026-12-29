// "Show in Finder" after a save: the files section reveals only a file this run itself saved through
// the session's downloads, looked up by name; any other name, a path, or an unfinished download is
// refused without touching the shell.

import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { on: vi.fn(), removeListener: vi.fn() },
  session: {}, shell: {},
  nativeImage: { createFromBuffer: () => ({ isEmpty: () => true }), createFromDataURL: () => ({ isEmpty: () => false }) },
}));

import { ARRIVAL_START_MS, createSection, MAX_REMEMBERED_SAVES, type RevealDownloadItem } from './sections/files';
import type { SectionContext } from './ipcRouter';

class FakeItem implements RevealDownloadItem {
  private readonly done: ((event: unknown, state: string) => void)[] = [];
  constructor(private readonly name: string, private readonly savePath: string) {}
  getFilename(): string { return this.name; }
  getSavePath(): string { return this.savePath; }
  getURL(): string { return `blob:app/${this.name}`; }
  once(_event: 'done', listener: (event: unknown, state: string) => void): unknown { this.done.push(listener); return this; }
  finish(state: 'completed' | 'cancelled' | 'interrupted'): void { for (const listener of this.done) listener({}, state); }
}

function setup(existing: (path: string) => boolean = () => true, revealWaitMs = 50, fileSize: (path: string) => number | null = () => 5) {
  let download = (_item: RevealDownloadItem) => undefined as void;
  const revealed: string[] = [];
  const section = createSection({ emit: vi.fn(), getWindow: () => null } as unknown as SectionContext, {
    onOpenPaths: () => () => undefined,
    tempRoot: () => '/nonexistent-temp-root',
    onDownload: (fn) => { download = fn; return () => { download = () => undefined; }; },
    showItemInFolder: (path) => { revealed.push(path); },
    fileExists: existing,
    fileSize,
    revealWaitMs,
  });
  void section.start?.();
  const reveal = (request: unknown) => (section.handlers['files.reveal'] as unknown as (r: unknown) => Promise<null>)(request);
  const save = (name: string, path: string, state: 'completed' | 'cancelled' | 'interrupted' | null = 'completed') => {
    const item = new FakeItem(name, path);
    download(item);
    if (state !== null) item.finish(state);
    return item;
  };
  return { section, revealed, reveal, save };
}

const codeOf = async (promise: Promise<unknown>) => promise.then(() => 'ok', (error: { desktopCode?: string }) => error.desktopCode);

describe('files.arrived (main)', () => {
  const ask = (s: ReturnType<typeof setup>, name: string, bytes = 5) =>
    (s.section.handlers['files.arrived'] as unknown as (r: unknown) => Promise<{ state: string }>)({ url: `blob:app/${name}`, bytes });

  it('says saved only when the whole file lies there, and otherwise what happened', async () => {
    const s = setup(undefined, 50, path => path.includes('gone') ? null : path.includes('part') ? 3 : 5);
    s.save('whole.png', '/dl/whole.png');
    s.save('gone.png', '/dl/gone.png');
    s.save('part.png', '/dl/part.png');
    s.save('stopped.png', '/dl/stopped.png', 'interrupted');
    expect(await Promise.all(['whole.png', 'gone.png', 'part.png', 'stopped.png'].map(async name => (await ask(s, name)).state)))
      .toEqual(['saved', 'missing', 'incomplete', 'stopped']);
  });

  it('waits for a download that has not begun or ended yet, and gives up on one that never begins', async () => {
    vi.useFakeTimers();
    try {
      const s = setup();
      const early = ask(s, 'a.png');
      const item = s.save('a.png', '/dl/a.png', null);
      await vi.advanceTimersByTimeAsync(20_000);
      item.finish('completed');
      expect(await early).toEqual({ state: 'saved' });
      const never = ask(s, 'b.png');
      await vi.advanceTimersByTimeAsync(ARRIVAL_START_MS);
      expect(await never).toEqual({ state: 'unknown' });
    } finally { vi.useRealTimers(); }
  });
});

describe('files.reveal (main)', () => {
  it('reveals the save path main recorded for a completed download', async () => {
    const s = setup();
    s.save('photo.png', '/Users/dev/Downloads/photo.png');
    await expect(s.reveal({ name: 'photo.png' })).resolves.toBeNull();
    expect(s.revealed).toEqual(['/Users/dev/Downloads/photo.png']);
  });

  it('refuses a name it never saved, and never reveals anything for it', async () => {
    const s = setup();
    s.save('photo.png', '/Users/dev/Downloads/photo.png');
    expect(await codeOf(s.reveal({ name: 'id_rsa' }))).toBe('not-found');
    expect(await codeOf(s.reveal({ name: 'Photo.png' }))).toBe('not-found');
    expect(s.revealed).toEqual([]);
  });

  it('never reveals a renderer-supplied path, even one main saved', async () => {
    const s = setup();
    s.save('photo.png', '/Users/dev/Downloads/photo.png');
    for (const name of ['/Users/dev/Downloads/photo.png', '../Downloads/photo.png', '/Users/dev/.ssh/id_rsa']) {
      expect(await codeOf(s.reveal({ name }))).toBe('not-found');
    }
    expect(s.revealed).toEqual([]);
  });

  it('does not remember a cancelled or interrupted download', async () => {
    const s = setup();
    s.save('a.png', '/Users/dev/Downloads/a.png', 'cancelled');
    s.save('b.png', '/Users/dev/Downloads/b.png', 'interrupted');
    expect(await codeOf(s.reveal({ name: 'a.png' }))).toBe('not-found');
    expect(await codeOf(s.reveal({ name: 'b.png' }))).toBe('not-found');
    expect(s.revealed).toEqual([]);
  });

  it('matches the uniquified name on disk too, and the newest save of a name wins', async () => {
    const s = setup();
    s.save('photo.png', '/Users/dev/Downloads/photo.png');
    s.save('photo.png', '/Users/dev/Downloads/photo (1).png');
    await s.reveal({ name: 'photo.png' });
    await s.reveal({ name: 'photo (1).png' });
    expect(s.revealed).toEqual(['/Users/dev/Downloads/photo (1).png', '/Users/dev/Downloads/photo (1).png']);
  });

  it('answers not-found when the saved file is gone', async () => {
    const s = setup(() => false);
    s.save('photo.png', '/Users/dev/Downloads/photo.png');
    expect(await codeOf(s.reveal({ name: 'photo.png' }))).toBe('not-found');
    expect(s.revealed).toEqual([]);
  });

  it('waits for a download of that name still in progress, and gives up after the wait', async () => {
    const s = setup(() => true, 5_000);
    const item = s.save('slow.png', '/Users/dev/Downloads/slow.png', null);
    const pending = s.reveal({ name: 'slow.png' });
    item.finish('completed');
    await expect(pending).resolves.toBeNull();
    expect(s.revealed).toEqual(['/Users/dev/Downloads/slow.png']);

    const quick = setup(() => true, 20);
    quick.save('never.png', '/Users/dev/Downloads/never.png', null);
    expect(await codeOf(quick.reveal({ name: 'never.png' }))).toBe('not-found');
    expect(quick.revealed).toEqual([]);
  });

  it('keeps a bounded list, and forgets everything when the section stops', async () => {
    const s = setup();
    s.save('first.png', '/Users/dev/Downloads/first.png');
    for (let index = 0; index < MAX_REMEMBERED_SAVES; index += 1) s.save(`n${index}.png`, `/Users/dev/Downloads/n${index}.png`);
    expect(await codeOf(s.reveal({ name: 'first.png' }))).toBe('not-found');
    await expect(s.reveal({ name: `n${MAX_REMEMBERED_SAVES - 1}.png` })).resolves.toBeNull();
    await s.section.stop?.();
    expect(await codeOf(s.reveal({ name: `n${MAX_REMEMBERED_SAVES - 1}.png` }))).toBe('not-found');
  });

  it('is unavailable, with no path text, when the shell cannot reveal', async () => {
    const item = new FakeItem('x.png', '/Users/dev/Downloads/x.png');
    const section = createSection({ emit: vi.fn(), getWindow: () => null } as unknown as SectionContext, {
      onOpenPaths: () => () => undefined,
      tempRoot: () => '/nonexistent-temp-root',
      onDownload: (fn) => { fn(item); return () => undefined; },
      showItemInFolder: () => { throw new Error('/Users/dev/Downloads/x.png gone'); },
      fileExists: () => true,
      revealWaitMs: 10,
    });
    void section.start?.();
    item.finish('completed');
    const error = await (section.handlers['files.reveal'] as unknown as (r: unknown) => Promise<null>)({ name: 'x.png' }).catch((e: unknown) => e);
    expect((error as { desktopCode?: string }).desktopCode).toBe('unavailable');
    expect(String((error as Error).message)).not.toContain('/Users');
  });
});
