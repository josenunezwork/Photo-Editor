import { beforeEach, expect, it, vi } from 'vitest';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { clearProjectChanges, recordNewest, retireProjectChange } from '@/state/projectUndoStack';
import { publishProjectUndoMenu } from '@/ui/projects/projectUndoMenu';
import type { ProjectWorkState } from '@/ui/projects/projectWorkState';
import { projectChangesOf, readAskWorkWords } from './askWorkState';

const read = vi.hoisted(() => ({ state: null as unknown }));
vi.mock('@/ui/projects/projectWorkState', () => ({ readProjectWorkState: async () => read.state }));
const { answerAskWorkWords } = await import('./askWorkStateTurn');

const PROJECT = { id: 'shop', name: 'Shop', createdAt: 1, documents: [] } as unknown as LibraryProject;
const place = { projectId: 'shop', documentId: null, drafts: 0 };
/** Photos that do not go back, as one does that is open with unsaved changes. */
let open: ReadonlySet<string>;
let pressed: number;
/** What the Keep on top holds once Undo has run. */
let held: readonly string[] | null;

function keep(asked: string, ids: readonly string[]) {
  recordNewest({ projectId: 'shop', createdAt: 1, field: 'photos', changes: ids.map(id => ({ id, before: null, after: 'kept' })),
    kept: { name: 'Keep', asked, undo: vi.fn(), redo: () => null, still: () => pressed && held && asked === 'sharper' ? held : ids } } as unknown as ProjectChange);
}
const rate = (id: string) => recordNewest({ projectId: 'shop', createdAt: 1, field: 'rating', changes: [{ id, before: 0, after: 4 }] } as unknown as ProjectChange);

const stand = (more: Partial<ProjectWorkState> = {}): ProjectWorkState => ({
  projectId: 'shop', name: 'Shop', photos: ['a', 'b', 'c'].map(id => ({ id, title: `Photo ${id}`, hasSavedEdit: true })), selectedIds: [],
  steps: projectChangesOf('shop').map(({ changes, kept, cannot }) => ({ name: kept?.name ?? 'Rating', asked: kept?.asked ?? null, canUndo: !cannot, canUndoPart: Boolean(kept),
    photoIds: changes.map(({ id }) => id), numberedIds: changes.map(({ id }) => id) })),
  redo: null, working: false, unsavedIds: [], heldIds: [], readyToKeep: 0, delivery: { currentIds: [], changedSinceIds: [], neverIds: ['a', 'b', 'c'], last: null }, ...more,
});
async function say(text: string, more?: Partial<ProjectWorkState>) {
  read.state = stand(more);
  return answerAskWorkWords(readAskWorkWords(text, place)!, () => undefined);
}
const left = () => projectChangesOf('shop').map(({ kept }) => kept?.asked ?? 'Rating');

beforeEach(() => {
  clearProjectChanges('shop');
  useLibraryStore.setState({ projects: [PROJECT] });
  open = new Set(); pressed = 0; held = null;
  publishProjectUndoMenu({ projectId: 'shop', createdAt: 1, busy: false, redo: async () => false, undo: async words => {
    pressed += 1;
    const [step] = projectChangesOf('shop');
    const stays = step!.changes.some(({ id }) => open.has(id));
    if (!stays && (!words?.only || held?.length === 0)) retireProjectChange(step!);
    words?.answer(stays ? 'One photo is open.' : step!.kept ? 'Keep undone.' : 'Rating undone.');
    return !stays;
  } });
  rate('a'); keep('brighter', ['a', 'b', 'c']); keep('sharper', ['a', 'b']);
});

it('presses Undo once for each step that was named, and no more', async () => {
  expect(await say('undo the last two')).toBe('“sharper” undone. “brighter” undone.');
  expect(left()).toEqual(['Rating']);
});

it('names the photos that went back, and none where Undo refused', async () => {
  held = ['a'];
  expect(await say('undo that on photo 2')).toBe('“sharper” undone. Photo: Photo b.');
  held = ['a', 'b'];
  expect(await say('undo that on photo 2')).toBe('“sharper” undone.');
});

it('names them also when nothing is left of the Keep and an older one holds the same photos', async () => {
  held = [];
  expect(await say('undo that on photos 1 and 2')).toBe('“sharper” undone. Photos: Photo a and Photo b.');
  expect(left()).toEqual(['brighter', 'Rating']);
});

it('knows no photo 0, and never takes the last one for it', async () => {
  expect(await say('undo that on photo 0')).toBe('Nothing was undone: that step did not change these photos.');
  expect(readAskWorkWords('undo that on photo 0', { ...place, drafts: 1 })).toBeNull();
  expect(await say('what did you do to photo 0')).toBe('There is no photo 0 here. The project has 3 photos.');
  expect(pressed).toBe(0);
});

it('answers a count of none, and presses nothing', async () => {
  expect(await say('undo the last 0')).toBe('Nothing was undone. The newest step is “sharper” on 2 photos.');
  expect(pressed).toBe(0);
});

it('says so when fewer steps are there than were named', async () => {
  expect(await say('undo the last 5 things')).toContain('Only 3 steps were there.');
  expect(left()).toEqual([]);
});

it('stops at a step that stays for one photo, and names the ones it did not reach', async () => {
  open = new Set(['c']);
  expect(await say('undo the last 5 things')).toBe('“sharper” undone. “brighter”: One photo is open. 1 older step was not undone.');
  expect(pressed).toBe(2);
  expect(left()).toEqual(['brighter', 'Rating']);
});

it('leaves a step that is under others, and says which words take it back', async () => {
  expect(await say('undo the brightening')).toBe('Nothing was undone. “brighter” on 3 photos is under “sharper” on 2 photos, which Undo takes back first. Say “undo the last 2” to take back both.');
  expect(pressed).toBe(0);
});

it('hears a take-back over live drafts only for photos the Keep still holds', () => {
  const drafting = { ...place, drafts: 1 };
  expect(readAskWorkWords('undo that on photo 2', drafting)).toMatchObject({ takeBack: { photos: [2] } });
  for (const words of ['undo that on photo 3', 'undo that', 'undo that for the selected ones']) expect(readAskWorkWords(words, drafting)).toBeNull();
});

it('never takes back what the same words want to keep', async () => {
  expect(await say('undo the brightening but keep the sharpening')).toBe('Nothing was undone. “sharper” on 2 photos came after “brighter” on 3 photos, and Undo goes back in order, so it would go too. Say “undo the last 2”, then ask for “sharper” again.');
  expect(pressed).toBe(0);
  expect(await say('undo the sharpening but keep the brightening')).toBe('“sharper” undone.');
  expect(left()).toEqual(['brighter', 'Rating']);
});

it('answers that no photo is held also when something else waits', async () => {
  expect(await say('are any held back', { unsavedIds: ['b'] })).toBe('Not saved: Photo b. No photo is held for a check.');
  expect(await say('are any held back', { heldIds: ['b'] })).not.toContain('No photo is held');
});
