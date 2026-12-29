// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectMethodSourceError, projectMethodSourceInput } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { askProjectExportFile } from '@/ui/automation/agentRun/creative/partner/host/askProjectExportFile';
import { ASK_PROJECT_COPY } from '@/ui/automation/agentRun/creative/partner/host/askProjectCopy';
import { projectDocumentItems } from '@/ui/projects/marketplace-batch-lazy/projectSource';
import { readProjectExportOriginal } from '@/ui/projects/projectEditExport';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { useProjectArchiveWorkflow } from '@/ui/projects/useProjectArchiveWorkflow';
import type { LibraryDocumentRef, LibraryDocumentSource, LibraryProject } from './types';
import { isLinkedSource, linkedSourceName, readLinkedFile } from './linkedSource';

const seam = vi.hoisted(() => ({ calls: [] as unknown[][], askRead: null as File | null, inBuild: null as null | ((read: (ref: LibraryDocumentRef) => Promise<File | null>) => Promise<void>) }));

// Every moved caller is counted through this wrapper; behaviour is the real module's.
vi.mock('./linkedSource', async importOriginal => {
  const real = await importOriginal<typeof import('./linkedSource')>();
  return { ...real, readLinkedFile: (...args: Parameters<typeof real.readLinkedFile>) => { seam.calls.push(args); return real.readLinkedFile(...args); } };
});
// askProjectExportFile hands its reader to projectEditExportFile; run only that reader.
vi.mock('@/ui/projects/projectEditExport', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/projectEditExport')>(),
  projectEditExportFile: async (_project: string, ref: LibraryDocumentRef, _choice: string, _actions: unknown,
    original: (ref: LibraryDocumentRef) => Promise<File | null>) => { seam.askRead = await original(ref); return null; },
}));
// The archive builder asks the hook for each linked file; capture that reader.
vi.mock('@/lib/project/projectArchive', () => ({
  buildProjectArchiveWithManifest: async (_project: LibraryProject, deps: { resolveHandleFile: (ref: LibraryDocumentRef) => Promise<File | null> }) => {
    await seam.inBuild?.(deps.resolveHandleFile);
    throw new Error('stop after the read');
  },
  projectRecordFieldsLeftOut: () => false,
}));

afterEach(() => { cleanup(); seam.calls = []; seam.askRead = null; seam.inBuild = null; });

type Grant = 'granted' | 'prompt' | 'denied';
type Disk = 'present' | 'missing' | 'revoked' | 'broken';

function fakeHandle(grant: Grant, disk: Disk = 'present') {
  const counts = { query: 0, request: 0, getFile: 0 };
  const handle = {
    name: 'linked.jpg',
    queryPermission: async () => { counts.query += 1; return grant === 'granted' ? 'granted' : grant === 'prompt' ? 'prompt' : 'denied'; },
    requestPermission: async () => { counts.request += 1; return grant === 'prompt' ? 'granted' : 'denied'; },
    getFile: async () => {
      counts.getFile += 1;
      if (disk === 'missing') throw new DOMException('gone', 'NotFoundError');
      if (disk === 'revoked') throw new DOMException('no', 'NotAllowedError');
      if (disk === 'broken') throw new TypeError('broken');
      const file = new File(['bytes'], 'linked.jpg', { type: 'image/jpeg', lastModified: 7 });
      // jsdom's File has no arrayBuffer().
      return Object.assign(file, { arrayBuffer: async () => new TextEncoder().encode('bytes').buffer });
    },
  } as unknown as FileSystemFileHandle;
  return { handle, counts };
}

function describeOutcome(result: unknown): string {
  if (result instanceof File) return `file:${result.name}:${result.size}`;
  if (result === null) return 'null';
  if (result && typeof result === 'object' && 'kind' in result) {
    const value = result as { kind: string; file?: File; bytes?: Uint8Array };
    return `${value.kind}:${value.file?.name ?? ''}:${value.bytes?.length ?? value.file?.size ?? ''}`;
  }
  return String(result);
}
function describeError(error: unknown): string {
  if (error instanceof ProjectMethodSourceError) return `method:${error.reason}:${error.message}:${error.unreadable ?? '-'}:${(error.cause as Error | undefined)?.name ?? '-'}`;
  if (error instanceof DOMException) return `dom:${error.name}`;
  if (error instanceof Error) return `${error.constructor.name}:${error.message}`;
  return String(error);
}
async function observe(run: () => Promise<unknown>) {
  try { return `ok ${describeOutcome(await run())}`; } catch (error) { return `throws ${describeError(error)}`; }
}

const handleSource = (handle: FileSystemFileHandle): LibraryDocumentSource => ({ kind: 'handle', handle });
const refOf = (handle: FileSystemFileHandle) => ({ id: 'a', title: 'A.jpg', source: handleSource(handle) }) as unknown as LibraryDocumentRef;

// Main's reader bodies at 65b10a91c3, verbatim apart from parameters, so each moved caller is compared with them.
const main = {
  async method(handle: FileSystemFileHandle, permission?: (h: FileSystemFileHandle) => Promise<boolean>) {
    if (permission && !await permission(handle)) throw new ProjectMethodSourceError('source-unavailable', 'project-photo-unavailable', { unreadable: 'no-access' });
    const file = await handle.getFile().catch((error: unknown) => {
      if (error instanceof DOMException && ['NotFoundError', 'NotAllowedError', 'SecurityError'].includes(error.name)) {
        throw new ProjectMethodSourceError('source-unavailable', 'project-photo-unavailable',
          { cause: error, unreadable: error.name === 'NotFoundError' ? 'missing' : 'no-access' });
      }
      throw error;
    });
    return { kind: 'handle', id: 'a', file };
  },
  async marketplace(handle: FileSystemFileHandle) {
    if (!await ensureReadPermission(handle)) throw new Error('unavailable'); const file = await handle.getFile(); return { kind: 'bytes' as const, bytes: new Uint8Array(await file.arrayBuffer()) };
  },
  async exportOriginal(handle: FileSystemFileHandle) {
    if (!await ensureReadPermission(handle)) throw new Error(PROJECT_LINKED_COPY.exportReadDenied);
    return handle.getFile();
  },
  async askExport(handle: FileSystemFileHandle) {
    if (!await ensureReadPermission(handle)) throw new Error(ASK_PROJECT_COPY.sourceChanged);
    return handle.getFile();
  },
  async archive(handle: FileSystemFileHandle, current: () => boolean) {
    if (!current()) return null;
    const granted = await ensureReadPermission(handle);
    return granted && current() ? handle.getFile() : null;
  },
  async panel(handle: FileSystemFileHandle) {
    const granted = await ensureReadPermission(handle);
    if (!granted) throw new Error('Permission to read the file was denied.');
    return handle.getFile();
  },
};

const queryOnly = async (handle: FileSystemFileHandle) => await handle.queryPermission?.({ mode: 'read' }) === 'granted';

/** Runs `during` inside a real archive build started from the hook, while the visit is current. */
async function withArchiveReader(during: (read: (ref: LibraryDocumentRef) => Promise<File | null>) => Promise<void>): Promise<void> {
  const project = { id: 'p', createdAt: 1, name: 'P', documents: [{ id: 'a' }] } as unknown as LibraryProject;
  useEditorStore.setState({ hubOpen: true });
  useCreativeStudioLayoutStore.setState({ open: false });
  useLibraryStore.setState({ hubSection: 'projects', hubProjectId: 'p', cullRequest: null, projectAutomationProjectId: null, projects: [project] });
  const ports = { reserveWork: () => ({ current: () => true, finish: () => undefined }), showFailure: () => undefined };
  const hook = renderHook(() => useProjectArchiveWorkflow('p', 1, ports));
  let ran = false;
  seam.inBuild = async read => { ran = true; await during(read); };
  await act(async () => { await hook.result.current.begin(document.createElement('button')); });
  await act(async () => { await hook.result.current.start(project); });
  expect(ran).toBe(true);
}

async function archiveRead(handle: FileSystemFileHandle): Promise<File | null> {
  let outcome = null as null | { value: File | null } | { error: unknown };
  await withArchiveReader(async read => {
    seam.calls = [];
    try { outcome = { value: await read(refOf(handle)) }; } catch (error) { outcome = { error }; }
  });
  if (!outcome) throw new Error('archive reader never ran');
  if ('error' in outcome) throw outcome.error;
  return outcome.value;
}

const CALLERS: Record<string, { run: (handle: FileSystemFileHandle) => Promise<unknown>; reference: (handle: FileSystemFileHandle) => Promise<unknown> }> = {
  'projectMethodSourceInput (no check)': {
    run: handle => projectMethodSourceInput({ documents: [refOf(handle)] }, 'a'), reference: handle => main.method(handle) },
  'projectMethodSourceInput (query-only check)': {
    run: handle => projectMethodSourceInput({ documents: [refOf(handle)] }, 'a', queryOnly), reference: handle => main.method(handle, queryOnly) },
  'projectMethodSourceInput (prompting check)': {
    run: handle => projectMethodSourceInput({ documents: [refOf(handle)] }, 'a', ensureReadPermission), reference: handle => main.method(handle, ensureReadPermission) },
  'projectDocumentItems load': {
    run: handle => projectDocumentItems({ id: 'p', name: 'P', documents: [refOf(handle)] } as unknown as LibraryProject)[0]!.load(new AbortController().signal),
    reference: handle => main.marketplace(handle) },
  readProjectExportOriginal: { run: handle => readProjectExportOriginal(handle, refOf(handle)), reference: handle => main.exportOriginal(handle) },
  'askProjectExportFile original reader': {
    run: async handle => { seam.askRead = null; await askProjectExportFile('p', refOf(handle), 'originals', {} as never, {} as never); return seam.askRead; },
    reference: handle => main.askExport(handle) },
  'useProjectArchiveWorkflow resolveHandleFile': {
    run: archiveRead,
    reference: handle => main.archive(handle, () => true) },
};

describe('readLinkedFile', () => {
  it('reads a granted file after one query and no prompt', async () => {
    const { handle, counts } = fakeHandle('granted');
    const result = await readLinkedFile(handleSource(handle), { mustBe: 'whatever-is-there', prompt: true });
    expect(result.ok && result.file.name).toBe('linked.jpg');
    expect(counts).toEqual({ query: 1, request: 0, getFile: 1 });
  });

  it('asks once in prompt mode and never in query mode', async () => {
    const asked = fakeHandle('prompt');
    expect((await readLinkedFile(handleSource(asked.handle), { mustBe: 'whatever-is-there', prompt: true })).ok).toBe(true);
    expect(asked.counts).toEqual({ query: 1, request: 1, getFile: 1 });
    const quiet = fakeHandle('prompt');
    expect(await readLinkedFile(handleSource(quiet.handle), { mustBe: 'whatever-is-there', prompt: false })).toEqual({ ok: false, reason: 'denied' });
    expect(quiet.counts).toEqual({ query: 1, request: 0, getFile: 0 });
  });

  it('reports a refused check as denied without opening the file', async () => {
    const { handle, counts } = fakeHandle('denied');
    expect(await readLinkedFile(handleSource(handle), { mustBe: 'whatever-is-there', prompt: true })).toEqual({ ok: false, reason: 'denied' });
    expect(counts).toEqual({ query: 1, request: 1, getFile: 0 });
  });

  it('maps NotFoundError to missing and NotAllowedError to no-access, keeping the original error', async () => {
    const missing = await readLinkedFile(handleSource(fakeHandle('granted', 'missing').handle), { mustBe: 'whatever-is-there', prompt: true });
    expect(missing.ok === false && missing.reason).toBe('missing');
    expect(missing.ok === false && 'error' in missing && missing.error.name).toBe('NotFoundError');
    const revoked = await readLinkedFile(handleSource(fakeHandle('granted', 'revoked').handle), { mustBe: 'whatever-is-there', prompt: true });
    expect(revoked.ok === false && revoked.reason).toBe('no-access');
  });

  it('rejects other read failures unchanged', async () => {
    await expect(readLinkedFile(handleSource(fakeHandle('granted', 'broken').handle), { mustBe: 'whatever-is-there', prompt: true })).rejects.toBeInstanceOf(TypeError);
  });

  it('reports a snapshot or a placeholder ref as unavailable', async () => {
    expect(await readLinkedFile({ kind: 'placeholder', reason: 'remote-handle' }, { mustBe: 'whatever-is-there', prompt: true })).toEqual({ ok: false, reason: 'unavailable' });
    expect(await readLinkedFile({ kind: 'snapshot', tileDocumentId: 't' }, { mustBe: 'whatever-is-there', prompt: true })).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('uses a caller check in place of its own, skips the check on null, and honours an opened file', async () => {
    const injected = fakeHandle('prompt');
    const check = vi.fn(async () => true);
    expect((await readLinkedFile(handleSource(injected.handle), { mustBe: 'whatever-is-there', prompt: true, permission: check })).ok).toBe(true);
    expect([check.mock.calls.length, injected.counts.query, injected.counts.request]).toEqual([1, 0, 0]);
    const skipped = fakeHandle('denied');
    expect((await readLinkedFile(handleSource(skipped.handle), { mustBe: 'whatever-is-there', prompt: false, permission: null })).ok).toBe(true);
    expect(skipped.counts).toEqual({ query: 0, request: 0, getFile: 1 });
    const opened = new File(['o'], 'opened.jpg');
    const withOpened = fakeHandle('granted');
    expect(await readLinkedFile(handleSource(withOpened.handle), { mustBe: 'whatever-is-there', prompt: false, opened })).toEqual({ ok: true, file: opened });
    expect(withOpened.counts).toEqual({ query: 1, request: 0, getFile: 0 });
  });

  it('stops before reading when the caller no longer wants the file', async () => {
    const { handle, counts } = fakeHandle('granted');
    expect(await readLinkedFile(handleSource(handle), { mustBe: 'whatever-is-there', prompt: true, stillWanted: () => false })).toEqual({ ok: false, reason: 'cancelled' });
    expect(counts).toEqual({ query: 1, request: 0, getFile: 0 });
  });

  it('names and recognises linked sources only', () => {
    const { handle } = fakeHandle('granted');
    expect(isLinkedSource(handleSource(handle))).toBe(true);
    expect(isLinkedSource({ kind: 'snapshot', tileDocumentId: 't' })).toBe(false);
    expect(linkedSourceName({ source: handleSource(handle) })).toBe('linked.jpg');
    expect(linkedSourceName({ source: { kind: 'placeholder', reason: 'remote-handle' } })).toBeNull();
  });
});

describe('moved readers keep main\'s calls and results', () => {
  const cases: [Grant, Disk][] = [['granted', 'present'], ['prompt', 'present'], ['denied', 'present'], ['granted', 'missing'], ['granted', 'revoked']];
  for (const [name, caller] of Object.entries(CALLERS)) {
    it.each(cases)(`${name}: %s / %s`, async (grant, disk) => {
      const before = fakeHandle(grant, disk);
      const expected = await observe(() => caller.reference(before.handle));
      const after = fakeHandle(grant, disk);
      seam.calls = [];
      const actual = await observe(() => caller.run(after.handle));
      expect({ outcome: actual, counts: after.counts }).toEqual({ outcome: expected, counts: before.counts });
      // Rule 12 counter: the moved caller reached readLinkedFile exactly once.
      expect(seam.calls).toHaveLength(1);
    });
  }

  it('the archive reader still re-checks the visit between the check and the read', async () => {
    const { handle, counts } = fakeHandle('prompt');
    // Leaving the project detail while the person answers the prompt: main read nothing.
    const leaving = { queryPermission: handle.queryPermission, getFile: handle.getFile,
      requestPermission: async () => { useLibraryStore.setState({ hubProjectId: null }); return handle.requestPermission!({ mode: 'read' }); } };
    expect(await archiveRead(leaving as unknown as FileSystemFileHandle)).toBeNull();
    expect(counts).toEqual({ query: 1, request: 1, getFile: 0 });
  });
});
