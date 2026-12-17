import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { methodSampleWitness, type MethodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import type { LibraryDocumentSource, LibraryProject } from '@/lib/library/types';
import { checkUndoneProjectMethodSource, projectMethodSourceMatches } from './projectMethodKeep';
import { ProjectMethodSourceError, projectMethodFolderWitnessCheckCount, readProjectMethodSource } from './projectMethodSourceReader';
import type { ProjectMethodScope, ProjectMethodTarget } from './projectMethodTypes';

// Ordinary (foreground) Method Keep rereads the photo's original and compares it with the run's witness. A folder
// File's lastModified is the time it was read, so the witness revision `file:<lastModified>:<size>` never repeats for a
// folder photo: the link, size, bytes and pixels must match instead. Handles and snapshots compare as before.

vi.mock('@/lib/image/open', () => {
  class ImageDecodeError extends Error {}
  return { ImageDecodeError, decodeBlobToSrgbBitmap: vi.fn(async () => ({ width: 2, height: 1, close: () => undefined })) };
});

const GRANT = 'a'.repeat(32);
const PATH = 'shoots/day 1/photo.png';
const PIXELS = new Uint8ClampedArray([10, 20, 30, 255, 40, 50, 60, 255]);
let clock = 1_000;

beforeEach(() => {
  // Every read builds a File with a new lastModified, exactly as the desktop host does.
  vi.spyOn(Date, 'now').mockImplementation(() => (clock += 1_000));
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(public width: number, public height: number) {}
    getContext() { return { drawImage: () => undefined, getImageData: () => ({ data: PIXELS.slice() }) }; }
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); installPlatformHost(webPlatformHost); });

function fakeFolders(bytes: () => Uint8Array, refuse?: 'denied' | 'not-found') {
  const reads: { grantId: string; path: string }[] = [];
  const refused = vi.fn(async () => ({ ok: false as const, code: 'failed' as const }));
  const folders = {
    read: async (request: { grantId: string; path: string }) => {
      reads.push(request);
      return refuse ? { ok: false as const, code: refuse } : { ok: true as const, value: bytes() };
    },
    grants: async () => ({ ok: true as const, value: [{ id: GRANT, name: 'Shoots' }] }),
    pick: refused, entries: refused, write: refused, reveal: refused, watch: refused, unwatch: refused, forget: refused,
    onChanged: () => () => {},
  } as unknown as PlatformFoldersSection;
  installPlatformHost({ ...webPlatformHost, folders });
  return { reads };
}

const project = (source: LibraryDocumentSource): LibraryProject =>
  ({ id: 'p', createdAt: 1, documents: [{ id: 'photo', title: 'Photo', source }] }) as unknown as LibraryProject;
const folder = (grantId = GRANT, path = PATH): LibraryDocumentSource => ({ kind: 'folder', grantId, path });

function reader() {
  // Counts browser permission prompts: a folder read never asks, and a handle read here only queries.
  const prompt = vi.fn(async () => true);
  const readSource = (p: LibraryProject, id: string) => readProjectMethodSource(p, id, { ensureReadPermission: prompt });
  return { prompt, readSource };
}

async function runTarget(p: LibraryProject, readSource: (p: LibraryProject, id: string) => Promise<LocalMethodSource>,
  edit?: (witness: MethodSampleWitness) => Record<string, unknown>): Promise<ProjectMethodTarget> {
  const witness = (await methodSampleWitness('photo', await readSource(p, 'photo')))!;
  return { documentRefId: 'photo', headTileDocumentId: null, revisionAtAdd: null, versionCount: 0,
    sourceJson: JSON.stringify(edit ? edit(witness) : witness) };
}

const BYTES = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);

async function keepFolder(latest: Uint8Array, link = folder()) {
  let bytes: Uint8Array = BYTES;
  const host = fakeFolders(() => bytes.slice());
  const { prompt, readSource } = reader();
  const started = project(folder());
  const target = await runTarget(started, readSource);
  bytes = latest;
  const before = projectMethodFolderWitnessCheckCount();
  const matches = await projectMethodSourceMatches(started, target, readSource, async () => project(link));
  return { matches, branch: projectMethodFolderWitnessCheckCount() - before, prompts: prompt.mock.calls.length, reads: host.reads };
}

it('keeps a folder photo whose File carries a new lastModified on every read', async () => {
  const result = await keepFolder(BYTES);
  expect(result).toMatchObject({ matches: true, branch: 1, prompts: 0 });
  expect(result.reads).toEqual([{ grantId: GRANT, path: PATH }, { grantId: GRANT, path: PATH }]);
});

it('refuses a folder photo with one changed byte at the same size, or a different size', async () => {
  const changed = BYTES.slice();
  changed[3] ^= 0xff;
  expect(await keepFolder(changed)).toMatchObject({ matches: false, branch: 1, prompts: 0 });
  expect(await keepFolder(new Uint8Array([...BYTES, 9]))).toMatchObject({ matches: false, branch: 1, prompts: 0 });
});

it('refuses a folder photo relinked to another path or grant during Keep, even with the same bytes', async () => {
  expect(await keepFolder(BYTES, folder(GRANT, 'shoots/day 2/photo.png'))).toMatchObject({ matches: false, branch: 1 });
  expect(await keepFolder(BYTES, folder('b'.repeat(32)))).toMatchObject({ matches: false, branch: 1 });
});

it('refuses a denied, missing or host-less folder read without prompting', async () => {
  for (const refuse of ['denied', 'not-found', 'no host'] as const) {
    fakeFolders(() => BYTES.slice());
    const { prompt, readSource } = reader();
    const p = project(folder());
    const target = await runTarget(p, readSource);
    if (refuse === 'no host') installPlatformHost(webPlatformHost);
    else fakeFolders(() => BYTES.slice(), refuse);
    const error = await projectMethodSourceMatches(p, target, readSource).then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(ProjectMethodSourceError);
    expect((error as ProjectMethodSourceError).reason).toBe('source-unavailable');
    expect(prompt).not.toHaveBeenCalled();
    // The Undo re-Keep check reports the same refusal as main for an unreadable original.
    expect(await checkUndoneProjectMethodSource(p, { projectCreatedAt: 1 } as ProjectMethodScope, target, readSource)).toBe('storage-refused');
  }
});

it('refuses a folder witness that recorded no byte digest or no size, as main does', async () => {
  fakeFolders(() => BYTES.slice());
  const { readSource } = reader();
  const p = project(folder());
  const noDigest = await runTarget(p, readSource, ({ originalByteDigest: _digest, ...rest }) => rest);
  expect(await projectMethodSourceMatches(p, noDigest, readSource)).toBe(false);
  const noSize = await runTarget(p, readSource, witness => ({ ...witness, revision: 'file:1' }));
  expect(await projectMethodSourceMatches(p, noSize, readSource)).toBe(false);
});

it('reads an old-shape run row (witness as main writes it for a folder photo) and keeps it when the bytes match', async () => {
  fakeFolders(() => BYTES.slice());
  const { readSource } = reader();
  const p = project(folder());
  const witness = (await methodSampleWitness('photo', await readSource(p, 'photo')))!;
  expect(witness.revision).toMatch(/^file:\d+:8$/);
  // The exact stored text main writes: the run-time lastModified is long gone by Keep time.
  const target: ProjectMethodTarget = { documentRefId: 'photo', headTileDocumentId: null, revisionAtAdd: null, versionCount: 0,
    sourceJson: JSON.stringify(witness) };
  expect(await projectMethodSourceMatches(p, target, readSource)).toBe(true);
});

it('a handle photo still compares lastModified exactly as main, and never reaches the folder branch', async () => {
  let lastModified = 5;
  const handle = { getFile: async () => new File([BYTES.slice()], 'photo.png', { type: 'image/png', lastModified }) } as unknown as FileSystemFileHandle;
  const { readSource } = reader();
  const p = project({ kind: 'handle', handle } as unknown as LibraryDocumentSource);
  const target = await runTarget(p, readSource);
  const before = projectMethodFolderWitnessCheckCount();
  expect(await projectMethodSourceMatches(p, target, readSource)).toBe(true);
  lastModified = 6;
  expect(await projectMethodSourceMatches(p, target, readSource, async () => p)).toBe(false);
  expect(projectMethodFolderWitnessCheckCount() - before).toBe(0);
});

it('a snapshot photo compares the whole witness and never reaches the folder branch', async () => {
  const source: LocalMethodSource = { width: 2, height: 1, rgba: new Uint8Array(PIXELS), identity: 'photo', revision: 'snapshot:t:0',
    decoder: 'library-snapshot-composite-v1', orientation: 1, profile: 'srgb', originalByteDigest: 'f'.repeat(64), originalByteLength: 8 };
  const readSource = vi.fn(async () => source);
  const p = project({ kind: 'snapshot', tileDocumentId: 't' } as unknown as LibraryDocumentSource);
  const target = await runTarget(p, readSource);
  const before = projectMethodFolderWitnessCheckCount();
  expect(await projectMethodSourceMatches(p, target, readSource)).toBe(true);
  expect(await projectMethodSourceMatches(p, target, async () => ({ ...source, revision: 'snapshot:t:1' }))).toBe(false);
  expect(projectMethodFolderWitnessCheckCount() - before).toBe(0);
});
