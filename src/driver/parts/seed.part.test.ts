// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DriverFile } from '@/driver/driverApi';

const h = vi.hoisted(() => {
  type Listener = () => void;
  interface Project { id: string; name: string; deletedAt?: number; colorTag?: string }
  const listeners = new Set<Listener>();
  const library = {
    projects: [] as Project[],
    renameProject: vi.fn(async (_id: string, _name: string) => ({ status: 'saved' })),
    setProjectColor: vi.fn(async (_id: string, _tag: string | null) => undefined),
  };
  const editor = { document: null as { id: string } | null };
  const actions = {
    openImageFile: vi.fn(async (_file: File, _mode?: 'open' | 'place') => {
      editor.document = { id: 'doc-opened' };
      return true as boolean | void;
    }),
    openFileList: vi.fn(async () => undefined),
  };
  return {
    library,
    editor,
    actions,
    addProject: (project: Project) => {
      library.projects = [...library.projects, project];
      listeners.forEach((listener) => listener());
    },
    listeners,
    requestDropProject: vi.fn(),
    showProjects: vi.fn(),
    sampleFiles: [new File([new Uint8Array([1])], 'Ceramic mug.jpg', { type: 'image/jpeg' })],
  };
});

vi.mock('@/state/libraryStore', () => ({
  useLibraryStore: {
    getState: () => h.library,
    subscribe: (listener: () => void) => { h.listeners.add(listener); return () => { h.listeners.delete(listener); }; },
  },
}));
vi.mock('@/state/editorStore', () => ({ useEditorStore: { getState: () => h.editor } }));
vi.mock('@/ui/hub/hubDropProject', () => ({ requestDropProject: h.requestDropProject }));
vi.mock('@/ui/hub/hubSampleProducts', () => ({
  SAMPLE_PRODUCT_FOLDER_NAME: 'Sample products',
  createSampleProductFiles: vi.fn(async () => h.sampleFiles),
}));
vi.mock('./navigate.part', () => ({
  showProjects: h.showProjects,
  requireCanvasActions: () => h.actions,
}));

const { SEED_MAX_BYTES, SEED_MAX_FILES, createSeed, driverFilesToFiles } = await import('./seed.part');

const png = (name: string, bytes: Uint8Array | string = new Uint8Array([137, 80, 78, 71])): DriverFile => ({ name, type: 'image/png', bytes });

/** The drop queue's consumer, in short: the Projects section saves the dropped folder as a project. */
function dropCreates(name: string, id = 'p-new') {
  h.requestDropProject.mockImplementation((request: { folderName: string }) => {
    queueMicrotask(() => h.addProject({ id, name: name || request.folderName }));
  });
}

beforeEach(() => {
  h.requestDropProject.mockReset();
  h.library.projects = [{ id: 'p-old', name: 'Old' }];
  h.editor.document = null;
});

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('seed refusals', () => {
  const refused: ReadonlyArray<readonly [string, () => DriverFile[]]> = [
    ['a text file', () => [{ name: 'notes.txt', type: 'text/plain' as DriverFile['type'], bytes: new Uint8Array([1]) }]],
    ['a forward slash', () => [png('dir/photo.png')]],
    ['a backslash', () => [png('dir\\photo.png')]],
    ['holdout', () => [png('holdout-1.png')]],
    ['heldout in any case', () => [png('Set-HeldOut.png')]],
    ['no files', () => []],
    ['too many files', () => Array.from({ length: SEED_MAX_FILES + 1 }, (_, index) => png(`p${index.toString()}.png`))],
    ['too many bytes', () => [png('a.png', new Uint8Array(SEED_MAX_BYTES / 2 + 1)), png('b.png', new Uint8Array(SEED_MAX_BYTES / 2 + 1))]],
  ];

  it.each(refused)('refuses %s before any drop is requested', async (_label, files) => {
    const seed = createSeed(window);
    await expect(seed.project({ name: 'Shots', files: files() })).rejects.toThrow(/Driver seed refused/);
    expect(h.requestDropProject).not.toHaveBeenCalled();
  });

  it.each(refused.slice(0, 5))('openImage refuses %s before opening', async (_label, files) => {
    await expect(createSeed(window).openImage(files()[0]!)).rejects.toThrow(/Driver seed refused/);
    expect(h.actions.openImageFile).not.toHaveBeenCalled();
  });

  it('refuses a project name with a separator or a held-out word', async () => {
    const seed = createSeed(window);
    await expect(seed.project({ name: 'a/b', files: [png('a.png')] })).rejects.toThrow(/path separator/);
    await expect(seed.project({ name: 'heldout set', files: [png('a.png')] })).rejects.toThrow(/held-out/);
    expect(h.requestDropProject).not.toHaveBeenCalled();
  });

  it('accepts exactly the limits', () => {
    expect(driverFilesToFiles(Array.from({ length: SEED_MAX_FILES }, (_, index) => png(`p${index.toString()}.png`)))).toHaveLength(SEED_MAX_FILES);
    expect(driverFilesToFiles([png('a.png', new Uint8Array(SEED_MAX_BYTES))])[0]!.size).toBe(SEED_MAX_BYTES);
  });
});

describe('seed.project', () => {
  it('creates the project through the drop queue, then labels it through the store', async () => {
    dropCreates('Shots');
    const seed = createSeed(window);
    const result = await seed.project({ name: 'Shots', files: [png('a.png'), png('b.png', btoa('\x89PNG'))], colorLabel: 'blue' });

    expect(result).toEqual({ projectId: 'p-new' });
    expect(h.showProjects).toHaveBeenCalledTimes(1);
    expect(h.requestDropProject).toHaveBeenCalledTimes(1);
    const request = h.requestDropProject.mock.calls[0]![0] as { files: File[]; handles: unknown[]; folderName: string };
    expect(request.folderName).toBe('Shots');
    expect(request.handles).toEqual([null, null]);
    expect(request.files.map((file) => [file.name, file.type, file.size])).toEqual([['a.png', 'image/png', 4], ['b.png', 'image/png', 4]]);
    expect(h.library.renameProject).not.toHaveBeenCalled();
    expect(h.library.setProjectColor).toHaveBeenCalledWith('p-new', 'blue');
  });

  it('renames a suffixed drop name back and clears the label for none', async () => {
    dropCreates('Shots (2)');
    await createSeed(window).project({ name: 'Shots', files: [png('a.png')], colorLabel: 'none' });
    expect(h.library.renameProject).toHaveBeenCalledWith('p-new', 'Shots');
    expect(h.library.setProjectColor).toHaveBeenCalledWith('p-new', null);
  });

  it("uses the sample products for files: 'sample'", async () => {
    dropCreates('Mine');
    await createSeed(window).project({ name: 'Mine', files: 'sample' });
    const request = h.requestDropProject.mock.calls[0]![0] as { files: File[]; folderName: string };
    expect(request.files).toBe(h.sampleFiles);
    expect(request.folderName).toBe('Mine');
  });

  it('rejects when the drop goes to editor tabs instead', async () => {
    h.requestDropProject.mockImplementation((request: { openInTabs: () => void }) => { request.openInTabs(); });
    await expect(createSeed(window).project({ name: 'Shots', files: [png('a.png')] })).rejects.toThrow(/opened as editor tabs/);
  });

  it('rejects with a message when no project appears', async () => {
    vi.useFakeTimers();
    const pending = createSeed(window).project({ name: 'Shots', files: [png('a.png')] });
    const assertion = expect(pending).rejects.toThrow(/timed out .* "Shots"/);
    await vi.advanceTimersByTimeAsync(130_000);
    await assertion;
    expect(h.listeners.size).toBe(0);
  });
});

describe('seed.project overlap', () => {
  it('two overlapping seeds each get the project their own drop created', async () => {
    // The drop queue saves requests in order, each a moment after it is taken.
    h.requestDropProject.mockImplementation((request: { folderName: string }) => {
      setTimeout(() => h.addProject({ id: `p-${request.folderName}`, name: request.folderName }), 10);
    });
    const seed = createSeed(window);
    const [a, b] = await Promise.all([
      seed.project({ name: 'A', files: [png('a.png')], colorLabel: 'red' }),
      seed.project({ name: 'B', files: [png('b.png')], colorLabel: 'blue' }),
    ]);
    expect(a).toEqual({ projectId: 'p-A' });
    expect(b).toEqual({ projectId: 'p-B' });
    expect(h.library.renameProject).not.toHaveBeenCalled();
    expect(h.library.setProjectColor.mock.calls).toEqual([['p-A', 'red'], ['p-B', 'blue']]);
  });

  it('ignores a project that someone else created meanwhile', async () => {
    h.requestDropProject.mockImplementation((request: { folderName: string }) => {
      queueMicrotask(() => h.addProject({ id: 'p-other', name: 'Holiday' }));
      setTimeout(() => h.addProject({ id: 'p-mine', name: `${request.folderName} (2)` }), 10);
    });
    expect(await createSeed(window).project({ name: 'Shots', files: [png('a.png')] })).toEqual({ projectId: 'p-mine' });
    expect(h.library.renameProject).toHaveBeenCalledWith('p-mine', 'Shots');
  });
});

describe('seed.sampleProject', () => {
  it('queues the drawn sample products as the "Sample products" folder, as the hub button does', async () => {
    dropCreates('Sample products', 'p-sample');
    expect(await createSeed(window).sampleProject()).toEqual({ projectId: 'p-sample' });
    const request = h.requestDropProject.mock.calls[0]![0] as { files: File[]; folderName: string; openInTabs: () => void };
    expect(request.files).toBe(h.sampleFiles);
    expect(request.folderName).toBe('Sample products');
    request.openInTabs();
    expect(h.actions.openFileList).toHaveBeenCalledWith(h.sampleFiles, {});
  });
});

describe('seed.openImage', () => {
  it("opens through the editor's openImageFile, as a drop on the editor does", async () => {
    const seed = createSeed(window);
    expect(await seed.openImage(png('one.png'))).toEqual({ documentId: 'doc-opened' });
    const [file, mode] = h.actions.openImageFile.mock.calls[0]!;
    expect([file.name, file.type, mode]).toEqual(['one.png', 'image/png', 'open']);

    await seed.openImage(png('two.png'), { as: 'layer' });
    expect(h.actions.openImageFile.mock.calls[1]![1]).toBe('place');
  });

  it('refuses a layer with no document and reports a refused open', async () => {
    await expect(createSeed(window).openImage(png('one.png'), { as: 'layer' })).rejects.toThrow(/needs an open document/);
    h.actions.openImageFile.mockResolvedValueOnce(false);
    await expect(createSeed(window).openImage(png('one.png'))).rejects.toThrow(/did not open/);
  });
});
