// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';

import type { AskFaceEvent, AskRoadRun } from '@/lib/automation/askFace/askFace';
import type { ProgramBoxOutcome, ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxJob } from '@/lib/automation/programBox/programBoxRun';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { clearProjectChanges, newestProjectChange, recordProjectChangeAt } from '@/state/projectUndoStack';
import { undoProjectGridChange } from '@/ui/projects/projectGridUndo';

import type { HomeProject } from './projectFiles';

vi.mock('@/lib/automation/program/programBoxPort', () => ({ programBoxPort: () => ({}) }));
vi.mock('@/lib/automation/programBox/programBoxRun', () => ({
  runProgramInBox: async (_port: unknown, { folder, pack }: ProgramBoxJob): Promise<ProgramBoxOutcome> => ({ answer: { did: 'done', say: 'All have one ground.', value: null }, printed: '',
    results: await Promise.all(folder.files.map(name => pack!({ kind: 'picture', name, width: 1, height: 1, bytes: new Uint8Array(4) } as ProgramBoxResult))) }),
}));
vi.mock('./photoPorts', () => ({ photoToolsCan: () => Promise.resolve({ ask: true, paint: false }) }));
vi.mock('./photoRoad', () => ({
  LOOKER: 'Claude', MOST_EDGE: 1, deskTextOf: () => Promise.resolve(() => null), photoSends: () => '', photoWay: () => Promise.resolve(null), photoDesk: () => ({ memory: null, photo: () => Promise.resolve(null) }),
  lookOverFiles: ({ first }: { first: object }) => Promise.resolve({ ...first, notes: [], seen: 'all', doubts: [{ name: 'c.jpg', why: 'Its shadow is faint.' }] }),
}));
vi.mock('@/lib/platform/host/platformHost', async (original) => { const own = await original<{ getPlatformHost: () => object }>(); return { ...own, getPlatformHost: () => ({ ...own.getPlatformHost(), ai: {} }) }; });
vi.mock('@/lib/automation/program/writeProgram', async original => ({
  ...await original<object>(), programWriters: () => Promise.resolve([{ id: 'claude', label: 'Claude Code', kind: 'cli', billing: 'own-account', availability: 'offered' }]),
  consentToWrite: () => ({ allowance: { spentUsd: 0 } }), askConnected: () => () => Promise.resolve('```js\nground();\n```'),
}));
vi.mock('@/ui/canvas/program-box-lazy/programGlance', () => ({ glanceAtFiles: () => Promise.resolve({ words: 'Photos.', pictures: [], open: null }), glanceAtOutcome: () => Promise.resolve({ words: 'Fine.', pictures: [] }) }));
const kept = vi.hoisted((): string[][] => []);
vi.mock('./projectFiles', () => ({ photoOfProject: (file: File) => ({ home, ref: { id: file.name, title: file.name } as LibraryDocumentRef }) }));

import { programRoad } from './programRoad';

const home: HomeProject = { projectId: 'p', keep: (projectId, made, _words, _signal, _onPicture, tell) => {
  const ids = made.map(({ of }) => of!.ref.id), left = new Set(ids);
  kept.push(ids);
  made.forEach((_, at) => { tell(at, { is: 'version' }); });
  useLibraryStore.setState(({ projects }) => ({ projects: [...projects] }));
  recordProjectChangeAt({ projectId, createdAt: 1, field: 'photos', changes: ids.map(id => ({ id, before: null, after: 'kept' })), kept: {
    undo: () => { const restored = left.size; left.clear(); return { status: 'done', restored, changedSince: 0, missing: 0 }; }, still: () => [...left], redo: () => null, noRedo: 'A Keep is not made again.',
  } } as ProjectChange);
  return Promise.resolve();
} };
const events: AskFaceEvent[] = [], anew = (): Extract<AskFaceEvent, { kind: 'did anew' }> => events.filter((one): one is Extract<AskFaceEvent, { kind: 'did anew' }> => one.kind === 'did anew').at(-1)!;
let work: AskRoadRun | undefined;
afterEach(() => { work?.drop(); clearProjectChanges(); });

it('two of three kept, taken back by Undo, and then all three kept', async () => {
  useLibraryStore.setState({ projects: [{ id: 'p', createdAt: 1, documents: [] } as unknown as LibraryProject] });
  const files = ['a.jpg', 'b.jpg', 'c.jpg'].map(name => new File(['a'], name)), road = programRoad({} as never);
  await road.sends(files, new AbortController().signal);
  work = road.begin({ words: 'One light ground', files, pictures: true }, (event) => { events.push(event); });
  await vi.waitFor(() => { expect(events.some(({ kind }) => kind === 'did')).toBe(true); }, { timeout: 1500 });
  expect(await work.keep([], () => undefined, ['c.jpg'])).toMatchObject({ waits: 1 });
  expect([kept, anew().keeps]).toEqual([[['a.jpg', 'b.jpg']], ['c.jpg']]);
  await undoProjectGridChange(newestProjectChange('p', 1)!);
  expect(anew()).toEqual({ kind: 'did anew', lines: ['Undone. 2 are not kept any more, and can be kept again.'], keeps: ['a.jpg', 'b.jpg', 'c.jpg'] });
  expect(await work.keep([], () => undefined)).toEqual({ went: '3 photos have a new version each, and the ones before are kept. One Undo takes back what is in the project.' });
  expect(kept.at(-1)).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);
});
