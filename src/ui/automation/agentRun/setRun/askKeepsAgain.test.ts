// @vitest-environment jsdom
/** One sheet of Ask over a project, kept more than once: the real road, Keep, storage and Undo. Only who writes, the box and who looks are stand-ins. */
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { AskFaceEvent, AskRoadRun } from '@/lib/automation/askFace/askFace';
import type { ProgramBoxOutcome, ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxJob } from '@/lib/automation/programBox/programBoxRun';
import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import { saveProjectDocumentSnapshotDetailed } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { clearProjectChanges, newestProjectChange } from '@/state/projectUndoStack';
import { programRoad } from '@/ui/canvas/ask-face-lazy/programRoad';
import { projectFiles } from '@/ui/canvas/ask-face-lazy/projectFiles';
import { undoProjectGridChange } from '@/ui/projects/projectGridUndo';

import { keepAskFiles } from './keepAskFiles';
import { takeAskParts } from './setRunAskParts';
import { onePhoto } from './setRunKeep';

vi.mock('@/lib/automation/program/programBoxPort', () => ({ programBoxPort: () => ({}) }));
vi.mock('@/lib/automation/programBox/programBoxRun', () => ({
  runProgramInBox: (_port: unknown, { folder }: ProgramBoxJob): Promise<ProgramBoxOutcome> => Promise.resolve({ answer: { did: 'done', say: 'All have one ground.', value: null }, printed: '',
    results: folder.files.map(name => ({ kind: 'picture', name, width: 4, height: 4, bytes: new Uint8Array(64).fill(200) }) as ProgramBoxResult) }),
}));
vi.mock('@/ui/canvas/ask-face-lazy/photoPorts', () => ({ photoToolsCan: () => Promise.resolve({ ask: true, paint: false }) }));
vi.mock('@/ui/canvas/ask-face-lazy/photoRoad', () => ({
  LOOKER: 'Claude', MOST_EDGE: 1, deskTextOf: () => Promise.resolve(() => null), photoSends: () => '', photoWay: () => Promise.resolve(null), photoDesk: () => ({ memory: null, photo: () => Promise.resolve(null) }),
  lookOverFiles: ({ first }: { first: object }) => Promise.resolve({ ...first, notes: [], seen: 'all', doubts: [] }),
}));
vi.mock('@/lib/platform/host/platformHost', async (original) => { const own = await original<{ getPlatformHost: () => object }>(); return { ...own, getPlatformHost: () => ({ ...own.getPlatformHost(), ai: {} }) }; });
vi.mock('@/lib/automation/program/writeProgram', async original => ({
  ...await original<object>(), programWriters: () => Promise.resolve([{ id: 'claude', label: 'Claude Code', kind: 'cli', billing: 'own-account', availability: 'offered' }]),
  consentToWrite: () => ({ allowance: { spentUsd: 0 } }), askConnected: () => () => Promise.resolve('```js\nground();\n```'),
}));
vi.mock('@/ui/canvas/program-box-lazy/programGlance', () => ({ glanceAtFiles: () => Promise.resolve({ words: 'Photos.', pictures: [], open: null }), glanceAtOutcome: () => Promise.resolve({ words: 'Fine.', pictures: [] }) }));
vi.mock('@/lib/export/encoderWorker', async original => ({ ...await original<object>(), encodeInWorker: () => Promise.resolve(new Blob(['a'])) }));
vi.mock('@/lib/library/thumbnailSizing', async original => ({ ...await original<object>(), pixelsToLibraryThumbnail: () => 'data:image/png;base64,AAAA' }));
const disk = vi.hoisted(() => ({ refuses: '' }));
vi.mock('@/lib/library/projectDocuments', async (original) => {
  const own = await original<{ saveProjectDocumentSnapshotAtIdV1: (given: { document: { name: string } }, ...more: unknown[]) => unknown }>();
  return { ...own, saveProjectDocumentSnapshotAtIdV1: (given: { document: { name: string } }, ...more: unknown[]) => (given.document.name === disk.refuses ? Promise.reject(new Error('disk')) : own.saveProjectDocumentSnapshotAtIdV1(given, ...more)) };
});

const ID = 'shop', events: AskFaceEvent[] = [], of = <K extends AskFaceEvent['kind']>(kind: K): Extract<AskFaceEvent, { kind: K }>[] => events.filter((one): one is Extract<AskFaceEvent, { kind: K }> => one.kind === kind);
const anew = () => of('did anew').at(-1)!, stored = async (): Promise<readonly LibraryDocumentRef[]> => (await loadProjectStrict(ID))!.documents;
const heads = async (): Promise<Record<string, string>> => Object.fromEntries((await stored()).map(({ id, source }) => [id, source.kind === 'snapshot' ? source.tileDocumentId : '']));
const undo = (): Promise<string> => undoProjectGridChange(newestProjectChange(ID, 1)!);
let work: AskRoadRun;
const keep = (...undecided: string[]) => work.keep([], () => undefined, undecided.map(name => `${name}.png`));
const done = (count: number): Promise<void> => vi.waitFor(() => { expect(of('did').length).toBeGreaterThanOrEqual(count); }, { timeout: 3000 });
async function fixA(): Promise<void> { const before = of('did').length; work.mend!({ name: 'a.png', why: 'The rim is too dark' }); await done(before + 1); }

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  events.length = 0;
  disk.refuses = '';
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
  expect(await keep()).toEqual({ went: '3 photos have a new version each, and the ones before are kept. One Undo takes back what is in the project.' });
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
  work.still('A little warmer');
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

it('a Keep that breaks off counts what came through as kept, and the next one takes the others alone', async () => {
  const sent = await heads();
  disk.refuses = 'b';
  expect(typeof await keep()).toBe('string');
  const now = await heads(), through = ['a', 'b', 'c'].filter(id => now[id] !== sent[id]);
  expect(through).toContain('a');
  expect(through).not.toContain('b');
  expect(anew().keeps).toEqual(['a', 'b', 'c'].filter(id => !through.includes(id)).map(id => `${id}.png`));
  disk.refuses = '';
  await keep();
  const last = await heads();
  expect([Object.keys(last), through.map(id => last[id]), last.b === sent.b]).toEqual([['a', 'b', 'c'], through.map(id => now[id]), false]);
});
