/** One sheet of Ask over a project, kept more than once: the real road, Keep, storage and Undo. Only who writes, the box and who looks are stand-ins. */
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { AskFaceEvent, AskRoadRun } from '@/lib/automation/askFace/askFace';
import type { ProgramBoxOutcome, ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxJob } from '@/lib/automation/programBox/programBoxRun';
import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import { saveProjectDocumentSnapshotDetailed } from '@/lib/library/projectDocuments';
import { projectPhotoLockKey } from '@/lib/library/projectPhotoOpenLock';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { subscribeKeptPhotoSettled } from '@/state/projectLongStep';
import { clearProjectChanges, newestProjectChange, projectChangesNewestFirst, retireProjectChange } from '@/state/projectUndoStack';
import { askSetKeepAllSnapshot, countMatchingBatchEntries, readAskSetKeepBatch } from '@/ui/automation/agentRun/creative/partner/askSetKeepAllBatch';
import { undoStoredAskSetKeepBatch } from '@/ui/automation/agentRun/creative/partner/useAskSetKeepUndo';
import { programRoad } from '@/ui/canvas/ask-face-lazy/programRoad';
import { projectFiles } from '@/ui/canvas/ask-face-lazy/projectFiles';
import { filesLeftBehind, leaveBehind } from '@/ui/canvas/program-box-lazy/finishedFiles';
import { undoProjectGridChange } from '@/ui/projects/projectGridUndo';

import { keepAskFiles } from './keepAskFiles';
import { takeAskParts } from './setRunAskParts';
import { onePhoto } from './setRunKeep';

vi.mock('@/lib/automation/program/programBoxPort', () => ({ programBoxPort: () => ({}) }));
vi.mock('@/lib/automation/programBox/programBoxRun', () => ({
  runProgramInBox: async (_port: unknown, { folder, readFile }: ProgramBoxJob): Promise<ProgramBoxOutcome> => {
    for (const name of folder.files) await readFile(name);
    return { answer: { did: 'done', say: 'All have one ground.', value: null }, printed: '',
      results: folder.files.map(name => ({ kind: 'picture', name, width: 4, height: 4, bytes: new Uint8Array(64).fill(200) }) as ProgramBoxResult) };
  },
}));
vi.mock('@/ui/canvas/ask-face-lazy/photoPorts', () => ({ photoToolsCan: () => Promise.resolve({ ask: true, paint: false }) }));
vi.mock('@/ui/canvas/ask-face-lazy/photoRoad', () => ({
  LOOKER: 'Claude', MOST_EDGE: 1, deskTextOf: () => Promise.resolve(() => null), photoSends: () => '', photoWay: () => Promise.resolve(null), photoDesk: () => ({ memory: null, photo: () => Promise.resolve(null) }),
  lookOverFiles: ({ first }: { first: object }) => Promise.resolve({ ...first, notes: [], seen: 'all', doubts: [] }),
}));
vi.mock('@/lib/platform/host/platformHost', async (original) => { const own = await original<{ getPlatformHost: () => object }>(); return { ...own, getPlatformHost: () => ({ ...own.getPlatformHost(), ai: {} }) }; });
vi.mock('@/lib/automation/program/writeProgram', async original => ({
  ...await original<object>(), programWriters: () => Promise.resolve([{ id: 'claude', label: 'Claude Code', kind: 'cli', billing: 'own-account', availability: 'offered' }]),
  consentToWrite: () => ({ allowance: { spentUsd: 0 } }), askConnected: () => (prompt: string) => Promise.resolve(prompt.includes('Fine.') ? 'KEEP' : '```js\nground();\n```'),
}));
vi.mock('@/ui/canvas/program-box-lazy/programGlance', () => ({ glanceAtFiles: () => Promise.resolve({ words: 'Photos.', pictures: [], open: null }), glanceAtOutcome: () => Promise.resolve({ words: 'Fine.', pictures: [] }) }));
vi.mock('@/ui/canvas/program-box-lazy/programBoxResults', async original => ({ ...await original<object>(), readForProgram: () => Promise.resolve({ width: 4, height: 4, data: new Uint8Array(64) }) }));
vi.mock('@/lib/export/encoderWorker', async original => ({ ...await original<object>(), encodeInWorker: () => Promise.resolve(new Blob(['a'])) }));
vi.mock('@/lib/library/thumbnailSizing', async original => ({ ...await original<object>(), pixelsToLibraryThumbnail: () => 'data:image/png;base64,AAAA' }));
const disk = vi.hoisted(() => ({ refuses: '', linkedWords: 'as sent', pauseBeforeReadLinked: null as null | (() => Promise<void>), onSaveSnapshot: null as null | ((name: string) => Promise<void> | void) }));
vi.mock('@/lib/library/linkedSource', async (original) => ({
  ...await original<object>(),
  readLinkedFile: async () => {
    if (disk.pauseBeforeReadLinked) await disk.pauseBeforeReadLinked();
    return { ok: true, file: new File([disk.linkedWords], 'a.png') };
  },
}));
vi.mock('@/lib/library/projectDocuments', async (original) => {
  const own = await original<{ saveProjectDocumentSnapshotAtIdV1: (given: { document: { name: string } }, ...more: unknown[]) => unknown }>();
  return {
    ...own,
    saveProjectDocumentSnapshotAtIdV1: async (given: { document: { name: string } }, ...more: unknown[]) => {
      if (disk.onSaveSnapshot) await disk.onSaveSnapshot(given.document.name);
      return given.document.name === disk.refuses ? Promise.reject(new Error('disk')) : own.saveProjectDocumentSnapshotAtIdV1(given, ...more);
    },
  };
});

/** Stand-in for Web Locks: lets a test mark photos as open in another window (a different clientId). */
function peerLocks(openIds: Set<string>) {
  const openName = (id: string) => `${scopedResourceName(PROCESS_RESOURCE_NAMES.projectPhotoOpen)}:${projectPhotoLockKey(ID, id)}`;
  return {
    request: async <T,>(name: string, optionsOrRun: unknown, maybeRun?: (lock: { name: string }) => Promise<T>): Promise<T> => {
      const run = typeof optionsOrRun === 'function' ? optionsOrRun as (lock: { name: string }) => Promise<T> : maybeRun!;
      return run({ name });
    },
    query: () => Promise.resolve({
      held: [...openIds].map(id => ({ name: openName(id), clientId: 'other-window', mode: 'shared' as const })),
      pending: [],
    }),
  };
}

const ID = 'shop', events: AskFaceEvent[] = [], of = <K extends AskFaceEvent['kind']>(kind: K): Extract<AskFaceEvent, { kind: K }>[] => events.filter((one): one is Extract<AskFaceEvent, { kind: K }> => one.kind === kind);
const anew = () => of('did anew').at(-1)!, stored = async (): Promise<readonly LibraryDocumentRef[]> => (await loadProjectStrict(ID))!.documents;
const heads = async (): Promise<Record<string, string>> => Object.fromEntries((await stored()).map(({ id, source }) => [id, source.kind === 'snapshot' ? source.tileDocumentId : '']));
const undo = (only?: ReadonlySet<string>): Promise<string> => undoProjectGridChange(newestProjectChange(ID, 1)!, false, only);
let work: AskRoadRun;
const keep = (...undecided: string[]) => work.keep([], () => undefined, undecided.map(name => `${name}.png`));
const done = (count: number): Promise<void> => vi.waitFor(() => { expect(of('did').length, JSON.stringify(events)).toBeGreaterThanOrEqual(count); }, { timeout: 1500 });
async function fixA(): Promise<void> { const before = of('did').length; work.mend!({ name: 'a.png', why: 'The rim is too dark' }); await done(before + 1); }

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  if (typeof localStorage !== 'undefined') localStorage.clear();
  leaveBehind([]);
  events.length = 0;
  disk.refuses = '';
  disk.linkedWords = 'as sent';
  disk.pauseBeforeReadLinked = null;
  disk.onSaveSnapshot = null;
  clearProjectChanges();
  useEditorStore.setState({ hubOpen: true });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  await takeAskParts({ looks: { primary: '', control: '', quiet: '' } });
  const documents = await Promise.all(['a', 'b', 'c'].map(async (id): Promise<LibraryDocumentRef> => {
    const { composite, document, reads } = onePhoto(id, { width: 4, height: 4, data: new Uint8ClampedArray(64).fill(40) }), saved = await saveProjectDocumentSnapshotDetailed({ document, fidelity: 'editable', composite, ...reads });
    return { id, title: id, width: 4, height: 4, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 1, source: { kind: 'snapshot', tileDocumentId: saved.tileDocumentId, fidelity: 'editable' } };
  }));
  useLibraryStore.setState({ projects: [await saveProject({ id: ID, name: 'Shop', createdAt: 1, updatedAt: 1, documents })], hubProjectId: ID });
  const files = (await projectFiles(documents, { projectId: ID, keep: keepAskFiles }))!, road = programRoad({} as never);
  await road.sends(files, new AbortController().signal);
  work = road.begin({ words: 'One light ground', files, pictures: true }, (event) => { events.push(event); });
  await done(1);
});
afterEach(() => { work.drop(); vi.unstubAllGlobals(); });

it('two of three kept, taken back by Undo, and then all three kept', async () => {
  const sent = await heads();
  expect(await keep('c')).toMatchObject({ waits: 1 });
  expect(anew().keeps).toEqual(['c.png']);
  await undo();
  expect(anew()).toMatchObject({ lines: ['Undone. 2 are not kept any more, and can be kept again.'], keeps: ['a.png', 'b.png', 'c.png'] });
  expect(await heads()).toEqual(sent);
  expect(await keep()).toMatchObject({ went: '3 photos have a new version each, and the ones before are kept. One Undo takes back what is in the project.' });
  expect(Object.keys(await heads())).toEqual(['a', 'b', 'c']);
});

it('a kept photo that is made again becomes its next version, also after an Undo; each Undo goes back by one', async () => {
  const sent = await heads();
  await keep('c');
  const first = await heads();
  await fixA();
  expect(await keep('c')).toMatchObject({ waits: 1, went: '2 photos have a new version each, and the ones before are kept. Undo takes back what is in the project, one Keep at a time.' });
  const second = await heads();
  expect([Object.keys(second), second.a === first.a, second.b]).toEqual([['a', 'b', 'c'], false, first.b]);
  await undo();
  expect(await heads()).toEqual(first);
  await keep('c');
  expect(Object.keys(await heads())).toEqual(['a', 'b', 'c']);
  await undo();
  await undo();
  expect([await heads(), anew().lines]).toEqual([sent, ['Undone. 2 are not kept any more, and can be kept again.']]);
});

it('Say More after a Keep gives the same photos their next version', async () => {
  await keep('c');
  const first = await heads(), before = of('did').length;
  work.still('A little warmer', 0);
  await done(before + 1);
  await keep();
  const second = await heads();
  expect([Object.keys(second), second.a === first.a, second.b === first.b]).toEqual([['a', 'b', 'c'], false, false]);
});

it('a photo that the person changed after our Keep stays as it is, and the result lies beside it', async () => {
  await keep('c');
  await fixA();
  // Theirs: saved by another way than this sheet.
  const a = (await stored()).find(({ id }) => id === 'a')!;
  await keepAskFiles(ID, [{ title: 'a', of: { ref: a, file: new File([], 'a.png') }, picture: () => Promise.resolve({ width: 4, height: 4, data: new Uint8ClampedArray(64).fill(90) }) }], 'by hand', new AbortController().signal, () => undefined, () => undefined);
  const theirs = await heads();
  expect(theirs.a).not.toBe(a.source.kind === 'snapshot' && a.source.tileDocumentId);
  expect(await keep('c')).toMatchObject({ went: expect.stringContaining('“a” was changed meanwhile, so it stays as it is.') as string });
  const now = await stored();
  expect([(await heads()).a, now.length, now.filter(({ title }) => title === 'a').length]).toEqual([theirs.a, 4, 2]);
});

it('a Keep that breaks off counts what came through as kept, its Undo restores all, and the next Keep takes the others alone', async () => {
  const sent = await heads();
  disk.refuses = 'b';
  expect(typeof await keep()).toBe('string');
  const now = await heads(), through = ['a', 'b', 'c'].filter(id => now[id] !== sent[id]);
  expect(through).toContain('a');
  expect(through).not.toContain('b');
  const remaining = ['a', 'b', 'c'].filter(id => !through.includes(id)).map(id => `${id}.png`);
  expect(anew().keeps).toEqual(remaining);
  // A retry that saves nothing new sends no spurious `did anew`.
  const anewBefore = of('did anew').length;
  disk.refuses = 'b';
  expect(typeof await keep(...(remaining.includes('c.png') ? ['c'] : []))).toBe('string');
  expect(of('did anew').length).toBe(anewBefore);
  // Undo of the broken Keep takes back what came through and restores all three to Keep.
  await undo();
  expect([await heads(), anew().keeps]).toEqual([sent, ['a.png', 'b.png', 'c.png']]);
  // Break off again, then finish with the next Keep.
  expect(typeof await keep()).toBe('string');
  const again = await heads(), through2 = ['a', 'b', 'c'].filter(id => again[id] !== sent[id]);
  expect(anew().keeps).toEqual(['a', 'b', 'c'].filter(id => !through2.includes(id)).map(id => `${id}.png`));
  disk.refuses = '';
  await keep();
  const last = await heads();
  expect([Object.keys(last), through2.map(id => last[id]), last.b === sent.b]).toEqual([['a', 'b', 'c'], through2.map(id => again[id]), false]);
});

it('two windows: a photo open in another window stays untouched with the result beside it, and one Undo takes both back', async () => {
  const sent = await heads(), openInOther = new Set(['a']);
  const origLocks = navigator.locks;
  Object.defineProperty(navigator, 'locks', { configurable: true, value: peerLocks(openInOther) });
  try {
    const out = await keep('c');
    expect(out).toMatchObject({ waits: 1, went: expect.stringContaining('“a” is open in another window, so it stays as it is.') as string });
    const afterKeep = await stored(), added = afterKeep.filter(({ id }) => !['a', 'b', 'c'].includes(id));
    expect([(await heads()).a, (await heads()).b !== sent.b, added.map(({ title }) => title)]).toEqual([sent.a, true, ['a']]);
    expect(afterKeep.find(({ id }) => id === 'a')?.title).toBe('a');
    openInOther.clear();
    await undo();
    expect([await heads(), (await stored()).map(({ id }) => id), anew().keeps]).toEqual([sent, ['a', 'b', 'c'], ['a.png', 'b.png', 'c.png']]);
  } finally { Object.defineProperty(navigator, 'locks', { configurable: true, value: origLocks }); }
});

it('two windows: a photo edited in another window while this cache is stale stays untouched and the result lands beside it', async () => {
  const sent = await heads();
  // Window B saves directly to IndexedDB while Window A's in-memory cache still holds `sent.a`.
  const fromDb = (await loadProjectStrict(ID))!, a = fromDb.documents.find(({ id }) => id === 'a')!;
  const { composite, document, reads } = onePhoto('a', { width: 4, height: 4, data: new Uint8ClampedArray(64).fill(90) });
  const peerSaved = await saveProjectDocumentSnapshotDetailed({ document, fidelity: 'editable', composite, ...reads });
  await saveProject({ ...fromDb, updatedAt: fromDb.updatedAt + 1, documents: fromDb.documents.map(doc => (doc.id === 'a' ? { ...doc, source: { kind: 'snapshot', tileDocumentId: peerSaved.tileDocumentId, fidelity: 'editable' } } : doc)) });
  expect(useLibraryStore.getState().projects[0]!.documents.find(({ id }) => id === 'a')!.source).toEqual(a.source);
  const out = await keep('c');
  expect(out).toMatchObject({ waits: 1, went: expect.stringContaining('“a” was changed meanwhile, so it stays as it is.') as string });
  const now = await stored();
  expect([(await heads()).a, (await heads()).b !== sent.b, now.length]).toEqual([peerSaved.tileDocumentId, true, 4]);
});

it('partial Undo across two windows unkeeps the removed new photo without losing it; an edited new photo stays kept and is not doubled', async () => {
  const openInOther = new Set(['a']);
  const origLocks = navigator.locks;
  Object.defineProperty(navigator, 'locks', { configurable: true, value: peerLocks(openInOther) });
  try {
    await keep('c');
    // Now `b` is busy in the other window during Undo: `b` stays (step stays newest), while the new photo beside `a` IS taken out.
    openInOther.clear();
    openInOther.add('b');
    await undo();
    const afterPartial = await stored();
    expect([afterPartial.map(({ id }) => id), anew().keeps]).toEqual([['a', 'b', 'c'], ['a.png', 'c.png']]);
    // Keep `a` again (still open in other window -> new photo beside `a`), then mark that new photo in another window so Undo leaves it alone.
    openInOther.clear();
    openInOther.add('a');
    await keep('c');
    const withNewA = (await loadProjectStrict(ID))!, newA = withNewA.documents.find(({ id }) => !['a', 'b', 'c'].includes(id))!;
    const rated = await saveProject({ ...withNewA, updatedAt: withNewA.updatedAt + 1, documents: withNewA.documents.map(doc => (doc.id === newA.id ? { ...doc, rating: 5 } : doc)) });
    useLibraryStore.setState({ projects: [rated] });
    openInOther.clear();
    await undo();
    // `newA` stayed in the project because it was rated: `a.png` must stay kept so the next Keep does not double it.
    expect([(await stored()).some(({ id }) => id === newA.id), anew().keeps]).toEqual([true, ['c.png']]);
    // The next Undo restores `b` from the first Keep while `newA` still stays kept.
    await undo();
    expect([(await stored()).some(({ id }) => id === newA.id), anew().keeps]).toEqual([true, ['b.png', 'c.png']]);
  } finally { Object.defineProperty(navigator, 'locks', { configurable: true, value: origLocks }); }
});

it('in a mixed Keep, an edited new photo stays kept after Undo while the version is taken back', async () => {
  const sent = await heads(), openInOther = new Set(['a']);
  const origLocks = navigator.locks;
  Object.defineProperty(navigator, 'locks', { configurable: true, value: peerLocks(openInOther) });
  try {
    await keep('c');
    const project = (await loadProjectStrict(ID))!, newA = project.documents.find(({ id }) => !['a', 'b', 'c'].includes(id))!;
    const rated = await saveProject({ ...project, updatedAt: project.updatedAt + 1, documents: project.documents.map(doc => (doc.id === newA.id ? { ...doc, rating: 5 } : doc)) });
    useLibraryStore.setState({ projects: [rated] });
    openInOther.clear();
    await undo();
    expect([(await heads()).b, (await stored()).some(({ id }) => id === newA.id), anew().keeps]).toEqual([sent.b, true, ['b.png', 'c.png']]);
  } finally { Object.defineProperty(navigator, 'locks', { configurable: true, value: origLocks }); }
});

it('a linked photo becomes a version across Keep, Fix This One, Undo and Keep again, and lands beside if its file changed on disk', async () => {
  work.drop();
  events.length = 0;
  clearProjectChanges();
  const linked: LibraryDocumentRef = { id: 'a', title: 'a', width: 4, height: 4, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 1, source: { kind: 'folder', grantId: 'a'.repeat(32), path: 'a.png' } };
  const others = (await stored()).filter(({ id }) => id !== 'a');
  useLibraryStore.setState({ projects: [await saveProject({ id: ID, name: 'Shop', createdAt: 1, updatedAt: 2, documents: [linked, ...others] })], hubProjectId: ID });
  const files = (await projectFiles([linked, ...others], { projectId: ID, keep: keepAskFiles }))!, road = programRoad({} as never);
  await road.sends(files, new AbortController().signal);
  work = road.begin({ words: 'One light ground', files, pictures: true }, (event) => { events.push(event); });
  await done(1);
  // Keep 1 -> snapshot version, Fix a -> Keep 2 -> second snapshot version (not beside).
  await keep('c');
  const first = (await stored()).find(({ id }) => id === 'a')!;
  expect(first.source.kind).toBe('snapshot');
  await fixA();
  await keep('c');
  const second = (await stored()).find(({ id }) => id === 'a')!;
  expect([(await stored()).length, second.source.kind, second.source.kind === 'snapshot' && first.source.kind === 'snapshot' && second.source.tileDocumentId !== first.source.tileDocumentId]).toEqual([3, 'snapshot', true]);
  // Two Undos return `a` to its folder link.
  await undo();
  expect((await stored()).find(({ id }) => id === 'a')!.source).toEqual(first.source);
  await undo();
  expect((await stored()).find(({ id }) => id === 'a')!.source).toEqual(linked.source);
  // File unchanged on disk -> Keep again makes a version.
  await keep('c');
  expect([(await stored()).length, (await stored()).find(({ id }) => id === 'a')!.source.kind]).toEqual([3, 'snapshot']);
  await undo();
  expect((await stored()).find(({ id }) => id === 'a')!.source).toEqual(linked.source);
  // File changed on disk -> linked photo stays untouched, result lands beside it.
  disk.linkedWords = 'edited outside';
  expect(await keep('c')).toMatchObject({ went: expect.stringContaining('“a” was changed meanwhile, so it stays as it is.') as string });
  expect([(await stored()).length, (await stored()).find(({ id }) => id === 'a')!.source]).toEqual([4, linked.source]);
});

it('partial Undo, single-photo Undo, and partial Undo All in Ask each unkeep only the reverted photo while another stays busy', async () => {
  const sent = await heads();
  await keep('c');
  const afterKeep1 = await heads();
  const openInOther = new Set(['b']);
  const origLocks = navigator.locks;
  Object.defineProperty(navigator, 'locks', { configurable: true, value: peerLocks(openInOther) });
  try {
    // Partial project Undo: `a` reverts while `b` is busy.
    await undo();
    expect([(await heads()).a, (await heads()).b, anew().keeps]).toEqual([sent.a, afterKeep1.b, ['a.png', 'c.png']]);
    // Re-keep `a` (leaving `c` waiting), then partial Undo All in Ask on the new Keep while `b` stays busy.
    await keep('c');
    const afterKeep2 = await heads();
    expect(afterKeep2.a).not.toBe(sent.a);
    openInOther.clear();
    await undo(new Set(['a']));
    expect([(await heads()).a, (await heads()).b, anew().keeps]).toEqual([sent.a, afterKeep1.b, ['a.png', 'c.png']]);
    // Re-keep `a`, then Undo All in Ask on Keep 1 while `b` is busy -> `a` from Keep 2 stays kept, then Undo All on Keep 2 with `b` busy reverts `a`.
    await keep('c');
    const batch2 = askSetKeepAllSnapshot().batches.at(-1)!;
    openInOther.add('b');
    await undoStoredAskSetKeepBatch(batch2);
    expect([(await heads()).a, anew().keeps]).toEqual([sent.a, ['a.png', 'c.png']]);
    // Next Keep saves BOTH `a` and `c` without losing `a`.
    openInOther.clear();
    await keep();
    const finalHeads = await heads();
    expect([finalHeads.a !== sent.a, finalHeads.b === afterKeep1.b, finalHeads.c !== sent.c]).toEqual([true, true, true]);
  } finally { Object.defineProperty(navigator, 'locks', { configurable: true, value: origLocks }); }
});

it('two Keeps return every kept photo across both presses, and Undo All on the first Keep settles its photo', async () => {
  await keep('b', 'c');
  const firstBatch = askSetKeepAllSnapshot().batches.at(-1)!;
  const doneKeep = await keep();
  expect(doneKeep).toMatchObject({ went: expect.stringContaining('3 photos have a new version each') as string });
  const kept = typeof doneKeep === 'object' && doneKeep !== null ? doneKeep.kept ?? [] : [];
  expect(kept.map(({ id }) => id).sort()).toEqual(['a', 'b', 'c']);
  const settled: { readonly id: string; readonly tile: string | undefined; readonly outcome: string }[] = [];
  const stop = subscribeKeptPhotoSettled((project, refId, tile, outcome) => {
    if (project === ID) settled.push({ id: refId, tile, outcome });
  });
  try {
    await undoStoredAskSetKeepBatch(firstBatch);
    expect(settled).toContainEqual({ id: 'a', tile: kept.find(({ id }) => id === 'a')!.tile, outcome: 'undone' });
  } finally { stop(); }
});

it('two windows: a peer window adding a photo while this cache is stale never steals the new photo id on Keep or Undo', async () => {
  const sent = await heads();
  const fromDb = (await loadProjectStrict(ID))!;
  const { composite, document, reads } = onePhoto('peer-x', { width: 4, height: 4, data: new Uint8ClampedArray(64).fill(77) });
  const peerSaved = await saveProjectDocumentSnapshotDetailed({ document, fidelity: 'editable', composite, ...reads });
  const peerRef: LibraryDocumentRef = { id: 'peer-x', title: 'peer-x', width: 4, height: 4, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 1, source: { kind: 'snapshot', tileDocumentId: peerSaved.tileDocumentId, fidelity: 'editable' } };
  await saveProject({ ...fromDb, updatedAt: fromDb.updatedAt + 1, documents: [...fromDb.documents, peerRef] });
  const openInOther = new Set(['a']);
  const origLocks = navigator.locks;
  Object.defineProperty(navigator, 'locks', { configurable: true, value: peerLocks(openInOther) });
  try {
    await keep('c');
    expect((await stored()).map(({ id }) => id)).toContain('peer-x');
    expect((await stored()).length).toBe(5);
    openInOther.clear();
    await undo();
    expect([(await stored()).map(({ id }) => id), (await heads()).b, anew().keeps]).toEqual([['a', 'b', 'c', 'peer-x'], sent.b, ['a.png', 'b.png', 'c.png']]);
  } finally { Object.defineProperty(navigator, 'locks', { configurable: true, value: origLocks }); }
});

it('a kept version edited since Keep stays, is told as staying, and is not doubled by the next Keep', async () => {
  const sent = await heads();
  await keep('c');
  const fromDb = (await loadProjectStrict(ID))!;
  const { composite, document, reads } = onePhoto('a-v2', { width: 4, height: 4, data: new Uint8ClampedArray(64).fill(123) });
  const editedSaved = await saveProjectDocumentSnapshotDetailed({ document, fidelity: 'editable', composite, ...reads });
  const editedProject = await saveProject({ ...fromDb, updatedAt: fromDb.updatedAt + 1, documents: fromDb.documents.map(doc => (doc.id === 'a' ? { ...doc, source: { kind: 'snapshot', tileDocumentId: editedSaved.tileDocumentId, fidelity: 'editable' } } : doc)) });
  useLibraryStore.setState({ projects: [editedProject] });
  await undo();
  expect([(await heads()).a, (await heads()).b, anew().keeps]).toEqual([editedSaved.tileDocumentId, sent.b, ['b.png', 'c.png']]);
  expect(anew().lines.join(' ')).toContain('“a” was changed since, so it stays as it is.');
  await keep();
  expect([(await stored()).length, (await heads()).a]).toEqual([3, editedSaved.tileDocumentId]);
});

it('a photo removed by hand is not Undone and never comes back with the next Keep', async () => {
  const openInOther = new Set(['a']);
  const origLocks = navigator.locks;
  Object.defineProperty(navigator, 'locks', { configurable: true, value: peerLocks(openInOther) });
  try {
    await keep('c');
    const newA = (await stored()).find(({ id }) => !['a', 'b', 'c'].includes(id))!;
    const anewCountBefore = of('did anew').length;
    await useLibraryStore.getState().removeDocumentFromProject(ID, newA.id);
    expect(of('did anew').length).toBe(anewCountBefore);
    await keep();
    expect((await stored()).map(({ id }) => id)).toEqual(['a', 'b', 'c']);
  } finally { Object.defineProperty(navigator, 'locks', { configurable: true, value: origLocks }); }
});

it('unloaded project: keep never reports done with nothing saved, Undo keeps its stored record and restores, and rated new photos are not unkept', async () => {
  // 5b: Undo while project is unloaded from useLibraryStore restores the undone photo and preserves busy entries in localStorage.
  const sent = await heads();
  await keep('c');
  const batch = askSetKeepAllSnapshot().batches.at(-1)!;
  const openInOther = new Set(['b']);
  const origLocks = navigator.locks;
  Object.defineProperty(navigator, 'locks', { configurable: true, value: peerLocks(openInOther) });
  try {
    useLibraryStore.setState({ projects: [] });
    await undo();
    expect((await heads()).a).toBe(sent.a);
    expect(readAskSetKeepBatch(batch.actionId)?.entries.map(({ refId }) => refId)).toEqual(['b']);
    // Recently deleted project never throws its stored batch away either.
    const live = (await loadProjectStrict(ID))!;
    await saveProject({ ...live, deletedAt: 999 });
    expect(await undoStoredAskSetKeepBatch(readAskSetKeepBatch(batch.actionId)!)).toBeNull();
    expect(readAskSetKeepBatch(batch.actionId)?.entries.map(({ refId }) => refId)).toEqual(['b']);
    // Restore project & reload store -> remaining entry undoes cleanly.
    const restored = await saveProject({ ...live, deletedAt: undefined });
    useLibraryStore.setState({ projects: [restored] });
    openInOther.clear();
    expect(await undoStoredAskSetKeepBatch(readAskSetKeepBatch(batch.actionId)!)).toMatchObject({ undone: 1, leftAlone: [] });
    expect((await heads()).b).toBe(sent.b);
  } finally { Object.defineProperty(navigator, 'locks', { configurable: true, value: origLocks }); }

  // 5c: Rated new photo is not wrongly unkept when project is unloaded and Keep step retires.
  const openFor5c = new Set(['a']);
  Object.defineProperty(navigator, 'locks', { configurable: true, value: peerLocks(openFor5c) });
  try {
    await keep('c');
    const newA = (await stored()).find(({ id }) => !['a', 'b', 'c'].includes(id))!;
    await useLibraryStore.getState().setDocumentRating(ID, newA.id, 5);
    expect(countMatchingBatchEntries(askSetKeepAllSnapshot().batches.at(-1)!, useLibraryStore.getState().projects[0])).toBe(1);
    const keepStep = projectChangesNewestFirst(ID, 1).find(step => step.field === 'photos')!;
    useLibraryStore.setState({ projects: [] });
    retireProjectChange(keepStep);
    expect(anew().keeps).not.toContain('a.png');
  } finally { Object.defineProperty(navigator, 'locks', { configurable: true, value: origLocks }); }

  // 5a: Unloading project while keepAskFiles awaits linked file read never returns null with 0 saved.
  work.drop();
  events.length = 0;
  clearProjectChanges();
  const linked: LibraryDocumentRef = { id: 'a', title: 'a', width: 4, height: 4, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 1, source: { kind: 'folder', grantId: 'a'.repeat(32), path: 'a.png' } };
  const others = (await stored()).filter(({ id }) => id === 'b' || id === 'c');
  useLibraryStore.setState({ projects: [await saveProject({ id: ID, name: 'Shop', createdAt: 1, updatedAt: 9, documents: [linked, ...others] })], hubProjectId: ID });
  const files = (await projectFiles([linked, ...others], { projectId: ID, keep: keepAskFiles }))!, road = programRoad({} as never);
  await road.sends(files, new AbortController().signal);
  work = road.begin({ words: 'One light ground', files, pictures: true }, (event) => { events.push(event); });
  await done(1);
  disk.pauseBeforeReadLinked = async () => { useLibraryStore.setState({ projects: [] }); };
  const out = await keep();
  expect(typeof out).toBe('string');
  expect((await stored()).find(({ id }) => id === 'a')!.source.kind).toBe('folder');
});

it('leaving mid-Keep never drops a photo refused as open, and parallel workers put each result in exactly one safe place', async () => {
  const sent = await heads();
  const openInOther = new Set(['a']);
  const origLocks = navigator.locks;
  let releaseQuery!: () => void;
  const queryEntered = new Promise<void>(resolve => {
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        ...peerLocks(openInOther),
        query: async () => {
          resolve();
          await new Promise<void>(r => { releaseQuery = r; });
          return peerLocks(openInOther).query();
        },
      },
    });
  });
  try {
    const keeping = keep('b', 'c');
    await queryEntered;
    work.leave();
    releaseQuery();
    await keeping;
    expect((await heads()).a).toBe(sent.a);
    expect((await stored()).map(({ id }) => id)).toEqual(['a', 'b', 'c']);
    expect(filesLeftBehind().map(f => f.from?.name ?? f.result.name).sort()).toEqual(['a.png', 'b.png', 'c.png']);
  } finally { Object.defineProperty(navigator, 'locks', { configurable: true, value: origLocks }); }
});

it('leaving mid-Keep with parallel workers puts saved photos only in the project and unsaved ones only in files left behind', async () => {
  const sent = await heads();
  const openInOther = new Set(['b']);
  const origLocks = navigator.locks;
  const origConc = navigator.hardwareConcurrency;
  let releaseA!: () => void;
  let releaseB!: () => void;
  const aSaving = new Promise<void>(resolve => {
    disk.onSaveSnapshot = async (name) => {
      if (name === 'a') {
        resolve();
        await new Promise<void>(r => { releaseA = r; });
      }
    };
  });
  const bQuerying = new Promise<void>(resolve => {
    const base = peerLocks(openInOther);
    const bKey = projectPhotoLockKey(ID, 'b');
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        ...base,
        request: async <T,>(name: string, optionsOrRun: unknown, maybeRun?: (lock: { name: string }) => Promise<T>): Promise<T> => {
          if (name.endsWith(bKey)) {
            resolve();
            await new Promise<void>(r => { releaseB = r; });
          }
          return base.request(name, optionsOrRun, maybeRun);
        },
      },
    });
  });
  Object.defineProperty(navigator, 'hardwareConcurrency', { configurable: true, value: 8 });
  try {
    const keeping = keep('c');
    await Promise.all([aSaving, bQuerying]);
    work.leave();
    releaseA();
    releaseB();
    await keeping;
    const afterHeads = await heads();
    expect([afterHeads.a !== sent.a, afterHeads.b === sent.b, afterHeads.c === sent.c]).toEqual([true, true, true]);
    expect(filesLeftBehind().map(f => f.from?.name ?? f.result.name).sort()).toEqual(['b.png', 'c.png']);
  } finally {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: origLocks });
    Object.defineProperty(navigator, 'hardwareConcurrency', { configurable: true, value: origConc });
  }
});

it('unloading the project from the store mid-Keep never doubles unchanged photos or reports them as changed', async () => {
  const sent = await heads();
  let unloaded = false;
  disk.onSaveSnapshot = (name) => {
    if (!unloaded && name === 'a') {
      unloaded = true;
      useLibraryStore.setState({ projects: [] });
    }
  };
  const origConc = navigator.hardwareConcurrency;
  Object.defineProperty(navigator, 'hardwareConcurrency', { configurable: true, value: 1 });
  try {
    const out = await keep('c');
    const afterDocs = await stored();
    const afterHeads = await heads();
    expect(typeof out).toBe('string');
    expect(afterDocs.filter(d => d.title === 'b')).toHaveLength(1);
    expect([afterDocs.length, afterHeads.a !== sent.a, afterHeads.b === sent.b]).toEqual([3, true, true]);
  } finally { Object.defineProperty(navigator, 'hardwareConcurrency', { configurable: true, value: origConc }); }
});

it('single-photo Undo of a changed photo removes only that photo from the stored Undo All batch', async () => {
  const sent = await heads();
  await keep('c');
  const batch = askSetKeepAllSnapshot().batches.at(-1)!;
  const fromDb = (await loadProjectStrict(ID))!;
  const { composite, document, reads } = onePhoto('a-v2', { width: 4, height: 4, data: new Uint8ClampedArray(64).fill(123) });
  const v2 = await saveProjectDocumentSnapshotDetailed({ document, fidelity: 'editable', composite, ...reads });
  const edited = await saveProject({
    ...fromDb,
    updatedAt: fromDb.updatedAt + 1,
    documents: fromDb.documents.map(d => (d.id === 'a' ? { ...d, source: { kind: 'snapshot', tileDocumentId: v2.tileDocumentId, fidelity: 'editable' } } : d)),
  });
  useLibraryStore.setState({ projects: [edited] });

  await undo(new Set(['a']));
  expect((await heads()).b).not.toBe(sent.b);
  expect(readAskSetKeepBatch(batch.actionId)?.entries.map(e => e.refId)).toEqual(['b']);
});

it('two windows: Undo All with a stale cache keeps the stored batch intact when the project is in Recently Deleted', async () => {
  await keep('c');
  const batch = askSetKeepAllSnapshot().batches.at(-1)!;
  const fromDb = (await loadProjectStrict(ID))!;
  await saveProject({ ...fromDb, updatedAt: fromDb.updatedAt + 1, deletedAt: 999 });
  expect(useLibraryStore.getState().projects[0]?.deletedAt).toBeUndefined();

  const out = await undoStoredAskSetKeepBatch(batch);
  expect(out).toBeNull();
  expect(readAskSetKeepBatch(batch.actionId)?.entries.map(e => e.refId).sort()).toEqual(['a', 'b']);
});

it('Project Undo after manual removal of one or all kept photos settles the removed entries and notifies listeners', async () => {
  const sent = await heads();
  await keep('c');
  const batchA = askSetKeepAllSnapshot().batches.at(-1)!;
  await useLibraryStore.getState().removeDocumentFromProject(ID, 'b');
  const photosStepA = projectChangesNewestFirst(ID, 1).find(s => s.field === 'photos')!;
  await undoProjectGridChange(photosStepA);
  expect((await heads()).a).toBe(sent.a);
  expect(projectChangesNewestFirst(ID, 1).filter(s => s.field === 'photos')).toHaveLength(0);
  expect(anew().lines.join(' ')).not.toContain('One Undo takes back');
  expect(readAskSetKeepBatch(batchA.actionId)).toBeNull();

  // Keep remaining photos, remove all of them in another window, then run Project Undo -> settled fires and batch clears.
  await keep();
  const batchB = askSetKeepAllSnapshot().batches.at(-1)!;
  const settled: string[] = [];
  const stop = subscribeKeptPhotoSettled((project, refId) => {
    if (project === ID) settled.push(refId);
  });
  try {
    const fromDb = (await loadProjectStrict(ID))!;
    await saveProject({ ...fromDb, updatedAt: fromDb.updatedAt + 1, documents: [] });
    const photosStepB = projectChangesNewestFirst(ID, 1).find(s => s.field === 'photos')!;
    await undoProjectGridChange(photosStepB);
    expect(projectChangesNewestFirst(ID, 1).filter(s => s.field === 'photos')).toHaveLength(0);
    expect(settled.sort()).toEqual(['a', 'c']);
    expect(readAskSetKeepBatch(batchB.actionId)).toBeNull();
  } finally { stop(); }
});
