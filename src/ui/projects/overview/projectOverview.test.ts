import { describe, expect, it } from 'vitest';

import type { ProjectMethodFixKind, ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { photoDeliveryHeadWitness, type ProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import type { ProjectExportReceipt } from '@/lib/library/projectExportActivity';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { catalogueStage, type CatalogueStageInputs } from '@/ui/projects/catalogue-flow/catalogueStage';
import { photoDecidedCounts } from './photoDecided';
import { projectCardDocumentSummary } from '@/ui/projects/browserModel';
import { EMPTY_PROJECT_PHOTO_QUERY, searchProjectPhotos } from '@/ui/projects/projectPhotoQueryModel';
import { projectCullWaiting, type ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import {
  PROJECT_STAGES, partitionChangedDelivery, projectNextStep, projectOverview, projectProgress, projectStageParts, sortingIsNext, type ProjectOverviewInput,
} from './projectOverview';
import { projectNextStepWords } from './projectOverviewCopy';

const photo = (index: number, over: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef => ({
  id: `p${index.toString()}`, title: `Photo ${index.toString()}`, width: 100, height: 100, layerCount: 1, thumbnail: null,
  source: { kind: 'snapshot', tileDocumentId: `tile-${index.toString()}` }, addedAt: 1, ...over,
});
const photos = (count: number, over: (index: number) => Partial<LibraryDocumentRef> = () => ({})) =>
  Array.from({ length: count }, (_, index) => photo(index, over(index)));
const version = (id: string) => ({ id, tileDocumentId: `old-${id}` }) as unknown as NonNullable<LibraryDocumentRef['versions']>[number];

const receipt = (over: Partial<ProjectExportReceipt> = {}): ProjectExportReceipt => ({
  id: 'r', projectId: 'p', projectCreatedAt: 1, at: 10, delivery: 'zip', total: 6, requested: 6, failed: 0, unrequested: 0, outcome: 'completed', ...over,
});
const heads = (delivered: readonly LibraryDocumentRef[]): ProjectDeliveryHeads => ({
  projectId: 'p', projectCreatedAt: 1, receiptId: 'r', at: 10, heads: Object.fromEntries(delivered.map(ref => [ref.id, photoDeliveryHeadWitness(ref)])),
});

type Seed = Partial<Omit<ProjectOverviewInput, 'lookStates' | 'resolvedStates' | 'fixKinds'>> & {
  readonly states?: Readonly<Record<string, ProjectPhotoLookState>>;
  readonly resolved?: Readonly<Record<string, ProjectPhotoResolvedLookState>>;
  readonly fixes?: Readonly<Record<string, ProjectMethodFixKind>>;
};
function overviewOf({ states = {}, resolved = {}, fixes = {}, ...over }: Seed) {
  return projectOverview({
    documents: [], receipt: null, heads: null, looksKnown: true, lookStates: new Map(Object.entries(states)),
    resolvedStates: new Map(Object.entries({ ...states, ...resolved })), fixKinds: new Map(Object.entries(fixes)), ...over,
  });
}
const counts = (overview: ReturnType<typeof projectOverview>) =>
  [overview.added, ...PROJECT_STAGES.map(stage => overview.ids[stage].size)];
const cullOf = (documents: readonly LibraryDocumentRef[]) => projectCullWaiting(projectCardDocumentSummary(documents), documents.length);
const running: ProjectWaiting = { label: 'Preparing 2 of 6…', destination: { kind: 'review', jobId: 'j', section: 'progress' } };

describe('projectOverview', () => {
  it('counts nothing in an empty project and has no progress to show', () => {
    const overview = overviewOf({});
    expect(counts(overview)).toEqual([0, 0, 0, 0, 0]);
    expect(projectProgress(overview)).toBeNull();
    expect(projectNextStep({ overview, waiting: null, cull: null })).toEqual({ kind: 'add' });
  });

  it('chooses no photo when every one is rejected, and asks about the rejects', () => {
    const documents = photos(4, () => ({ flag: 'reject' }));
    const overview = overviewOf({ documents });
    expect(counts(overview)).toEqual([4, 0, 0, 0, 0]);
    expect(projectProgress(overview)).toBeNull();
    expect(projectNextStep({ overview, waiting: null, cull: cullOf(documents) })).toMatchObject({ kind: 'sort', waiting: { label: '4 rejects to review' } });
  });

  it('leaves rejects and photos left out by the person out of every later stage', () => {
    const documents = photos(4, index => index === 0 ? { flag: 'reject', versions: [version('v')] } : {});
    const overview = overviewOf({ documents, states: { p0: 'kept', p1: 'needs-check' }, resolved: { p1: 'fixed' }, fixes: { p1: 'left-out' }, heads: heads(documents), receipt: receipt() });
    expect([...overview.ids.chosen]).toEqual(['p2', 'p3']);
    expect(counts(overview)).toEqual([4, 2, 0, 0, 2]);
  });

  it('mid-run: drafts are not edited until one is kept, and the run is the next step', () => {
    const documents = photos(6);
    const overview = overviewOf({ documents, states: { p0: 'kept', p1: 'ready', p2: 'ready', p3: 'needs-check' }, resolved: { p2: 'held' } });
    expect([...overview.ids.edited]).toEqual(['p0']);
    expect([...overview.drafts]).toEqual(['p1', 'p2']);
    expect([...overview.ids.checked]).toEqual(['p0']);
    expect(projectNextStep({ overview, waiting: running, cull: null })).toEqual({ kind: 'work', waiting: running });
  });

  it('counts a saved edit as edited, not checked, and a replaced file as neither', () => {
    const replacedSource = { tileDocumentId: 'tile-1', archivedVersionId: 'v1', priorVersionIds: ['v1'] };
    const documents = [photo(0, { versions: [version('v0')] }), photo(1, { versions: [version('v1')], replacedSource } as Partial<LibraryDocumentRef>)];
    const overview = overviewOf({ documents });
    expect([...overview.ids.edited]).toEqual(['p0']);
    expect([...overview.ids.checked]).toEqual([]);
  });

  it('counts a photo brought back with saved edits as edited, unless replaced later', () => {
    const replacedSource = { tileDocumentId: 'tile-1', archivedVersionId: 'v1', priorVersionIds: ['v1'] };
    const documents = [
      photo(0, { edited: true }),
      photo(1, { edited: true, replacedSource } as Partial<LibraryDocumentRef>),
      photo(2, { edited: true, source: { kind: 'handle', handle: { kind: 'file', name: 'a.jpg' } as FileSystemFileHandle } }),
    ];
    const overview = overviewOf({ documents });
    expect([...overview.ids.edited]).toEqual(['p0']);
  });

  it('a new draft over a saved edit is waiting, so the photo is not checked', () => {
    const overview = overviewOf({ documents: [photo(0, { versions: [version('v0')] })], states: { p0: 'ready' } });
    expect(counts(overview)).toEqual([1, 1, 1, 0, 0]);
  });

  it('counts a photo left as it was as checked, not edited', () => {
    const overview = overviewOf({ documents: photos(1), states: { p0: 'needs-check' }, resolved: { p0: 'fixed' }, fixes: { p0: 'original' } });
    expect(counts(overview)).toEqual([1, 1, 0, 1, 0]);
  });

  it('delivers every settled photo: the originals the person chose go out, the ones left out never do', () => {
    const documents = photos(40);
    const states = Object.fromEntries(documents.map((ref, index) => [ref.id, index < 30 ? 'kept' : 'needs-check'] as const));
    const fixes = Object.fromEntries(documents.slice(30).map((ref, index) => [ref.id, index < 6 ? 'original' : 'left-out'] as const));
    const resolved = Object.fromEntries(documents.slice(30).map(ref => [ref.id, 'fixed'] as const));
    const before = overviewOf({ documents, states, resolved, fixes });
    expect(before.toDeliver).toBe(36);
    // An export from before the originals went out: they are still to send, and the photos left out are not "changed".
    const older = overviewOf({ documents, states, resolved, fixes, heads: heads(documents.slice(0, 30)), receipt: receipt({ total: 30, requested: 30 }) });
    expect(projectNextStep({ overview: older, waiting: null, cull: null })).toEqual({ kind: 'export-changed', count: 6 });
    const after = overviewOf({ documents, states, resolved, fixes, heads: heads(documents.slice(0, 36)), receipt: receipt({ total: 36, requested: 36 }) });
    expect(projectProgress(after)).toEqual({ done: 36, of: 36 });
    expect(projectNextStep({ overview: after, waiting: null, cull: null })).toEqual({ kind: 'done' });
  });

  it('a photo changed after its export is no longer delivered, unless its file would come out the same', () => {
    const before = photos(3);
    const documents = before.map((ref, index) => index < 2 ? { ...ref, revisionAtAdd: 9 } : ref);
    const seed = { documents, heads: heads(before), receipt: receipt() };
    expect([...overviewOf(seed).ids.delivered]).toEqual(['p2']);
    const same = overviewOf({ ...seed, sameContent: new Set(['p1']) });
    expect([...same.ids.delivered]).toEqual(['p1', 'p2']);
    expect(projectNextStep({ overview: same, waiting: null, cull: null })).toEqual({ kind: 'export-changed', count: 1 });
  });

  it('after a failed export: counts only what was written, and offers the rest', () => {
    const documents = photos(6);
    const overview = overviewOf({ documents, heads: heads(documents.slice(0, 2)), receipt: receipt({ requested: 2, failed: 4 }) });
    expect(projectProgress(overview)).toEqual({ done: 2, of: 6 });
    expect(projectNextStep({ overview, waiting: null, cull: null })).toEqual({ kind: 'finish-export', count: 4 });
  });

  it('after an export that wrote nothing: zero delivered is known, and all photos are still to go', () => {
    const overview = overviewOf({ documents: photos(6), receipt: receipt({ requested: 0, failed: 6 }) });
    expect(projectProgress(overview)).toEqual({ done: 0, of: 6 });
    expect(projectNextStep({ overview, waiting: null, cull: null })).toEqual({ kind: 'finish-export', count: 6 });
  });

  it('says nothing about delivery when an export wrote photos nobody recorded', () => {
    const overview = overviewOf({ documents: photos(6), receipt: receipt({ requested: 3, unrequested: 3, outcome: 'stopped' }) });
    expect(overview.deliveryKnown).toBe(false);
    expect(projectProgress(overview)).toBeNull();
    expect(projectNextStep({ overview, waiting: null, cull: null })).toBeNull();
  });

  it('reports an interrupted export on the project card, with exact remaining count when streamed photos are recorded', () => {
    const documents = photos(6);
    const streamed = overviewOf({
      documents,
      heads: heads(documents),
      receipt: receipt({ id: 'r-broken', delivery: 'folder', requested: 1, unrequested: 5, outcome: 'interrupted' }),
      interruptedDelivered: new Set(['p0', 'p1']),
    });
    expect(streamed.deliveryKnown).toBe(true);
    expect(projectProgress(streamed)).toEqual({ done: 2, of: 6 });
    const streamedStep = projectNextStep({ overview: streamed, waiting: null, cull: null });
    expect(streamedStep).toEqual({ kind: 'finish-export', count: 4 });
    expect(projectNextStepWords(streamedStep!)).toBe('Export cut short · 4 left');

    const unrecorded = overviewOf({
      documents,
      receipt: receipt({ id: 'r-old', delivery: 'folder', requested: 2, unrequested: 4, outcome: 'interrupted' }),
    });
    expect(unrecorded.deliveryKnown).toBe(false);
    const unrecordedStep = projectNextStep({ overview: unrecorded, waiting: null, cull: null });
    expect(unrecordedStep).toEqual({ kind: 'finish-export', count: null });
    expect(projectNextStepWords(unrecordedStep!)).toBe('Export interrupted');
  });

  it('after a small export broke off, still counts what earlier exports delivered', () => {
    const before = photos(6);
    const documents = before.map((ref, index) => index < 3 ? { ...ref, revisionAtAdd: 9 } : ref);
    const overview = overviewOf({ documents, heads: { ...heads(before), receiptId: 'r-week' },
      receipt: receipt({ id: 'r-changed', delivery: 'zip', total: 3, requested: 0, unrequested: 3, outcome: 'interrupted' }) });
    expect([...overview.ids.delivered]).toEqual(['p3', 'p4', 'p5']);
    expect(projectNextStep({ overview, waiting: null, cull: null })).toEqual({ kind: 'finish-export', count: 3 });
  });

  it('counts photos from another device as chosen and as blocked, never as ready to export', () => {
    const documents = photos(3, index => index === 0 ? { source: { kind: 'placeholder', reason: 'remote-handle' } as LibraryDocumentRef['source'] } : {});
    const overview = overviewOf({ documents, states: { p1: 'kept' } });
    expect([...overview.ids.blocked]).toEqual(['p0']);
    expect(overview.toDeliver).toBe(2);
  });

  it('the parts of the bar add up to Chosen', () => {
    const documents = photos(10, index => index === 9 ? { flag: 'reject' } : {});
    const overview = overviewOf({ documents, states: { p0: 'kept', p1: 'kept', p2: 'ready' }, heads: heads(documents.slice(0, 1)), receipt: receipt() });
    expect(projectStageParts(overview.ids)).toEqual({ delivered: 1, checked: 1, edited: 0, chosen: 7 });
  });

  it('each stage filter shows exactly the photos its number counts', () => {
    const documents = photos(600, index => index % 10 === 0 ? { flag: 'reject' } : {});
    const states = Object.fromEntries(documents.slice(0, 300).map((ref, index) => [ref.id, index < 200 ? 'kept' : 'ready'] as const));
    const overview = overviewOf({ documents, states, heads: heads(documents.slice(0, 100)), receipt: receipt() });
    expect(counts(overview)).toEqual([600, 540, 180, 180, 90]);
    for (const stage of PROJECT_STAGES) {
      const shown = searchProjectPhotos(documents, { ...EMPTY_PROJECT_PHOTO_QUERY, lookState: `stage-${stage}` }, undefined, undefined, undefined, overview.ids);
      expect(shown.map(ref => ref.id)).toEqual([...overview.ids[stage]]);
    }
  });

  it('a stage filter without the sets shows no photo, never every photo', () => {
    expect(searchProjectPhotos(photos(3), { ...EMPTY_PROJECT_PHOTO_QUERY, lookState: 'stage-edited' })).toEqual([]);
  });
});

describe('projectNextStep', () => {
  it('stops asking about rejects once a photo is edited or exported', () => {
    const documents = photos(6, index => index === 0 ? { flag: 'reject' } : {});
    const fresh = overviewOf({ documents });
    expect(sortingIsNext(fresh)).toBe(true);
    const edited = overviewOf({ documents, states: { p1: 'kept' } });
    expect(projectNextStep({ overview: edited, waiting: null, cull: cullOf(documents) })).toEqual({ kind: 'todo', edited: 1, todo: 4 });
    const allChosenKept = overviewOf({ documents, states: Object.fromEntries(documents.slice(1).map(ref => [ref.id, 'kept' as const])) });
    expect(projectNextStep({ overview: allChosenKept, waiting: null, cull: cullOf(documents) })).toEqual({ kind: 'export', count: 5 });
    const delivered = overviewOf({ documents, heads: heads(documents.slice(1)), receipt: receipt({ total: 5, requested: 5 }) });
    expect(projectNextStep({ overview: delivered, waiting: null, cull: cullOf(documents) })).toEqual({ kind: 'done' });
  });

  it('counts the first save of a photo linked to a file, which shelves no version, and no photo that is its original again', () => {
    const saved = { source: { kind: 'snapshot', tileDocumentId: 't' }, originalFolder: { grantId: 'g', path: 'a.jpg' } } as Partial<LibraryDocumentRef>;
    expect(overviewOf({ documents: [photo(0, saved), photo(1)] }).ids.edited).toEqual(new Set(['p0']));
    // Undo went back to the imported picture and shelved the edit.
    const undone = { source: { kind: 'snapshot', tileDocumentId: 'first' }, importedSnapshot: { tileDocumentId: 'first' }, versions: [version('v')] } as unknown as Partial<LibraryDocumentRef>;
    expect(overviewOf({ documents: [photo(0, undone)] }).ids.edited.size).toBe(0);
  });

  it('counts a photo changed before its first save, and neither one saved as it was opened nor an imported file', () => {
    const documents = [photo(0, { revisionAtAdd: 4 }), photo(1, { revisionAtAdd: 1 }), photo(2, { revisionAtAdd: 4, sourceByteHash: 'a'.repeat(64) })];
    const overview = overviewOf({ documents });
    expect([...overview.ids.edited]).toEqual(['p0']);
    expect([...overview.ids.todo]).toEqual(['p1', 'p2']);
  });

  it('drafts are past sorting and past "no look yet", though they are not edits', () => {
    const documents = photos(6, index => index === 0 ? { flag: 'reject' } : {});
    const overview = overviewOf({ documents, states: { p1: 'ready' }, resolved: { p1: 'held' } });
    expect(overview.ids.edited.size).toBe(0);
    expect(overview.ids.todo.size).toBe(4);
    expect(sortingIsNext(overview)).toBe(false);
    expect(projectNextStep({ overview, waiting: null, cull: cullOf(documents) })).toBeNull();
  });

  it('is unknown, not a guess, while the look records are unread', () => {
    expect(projectNextStep({ overview: overviewOf({ documents: photos(6), looksKnown: false }), waiting: null, cull: null })).toBeNull();
  });

  it('never says "0 photos have no look yet" when every photo is out', () => {
    const documents = photos(6);
    const fixes = Object.fromEntries(documents.map(ref => [ref.id, 'left-out' as const]));
    const resolved = Object.fromEntries(documents.map(ref => [ref.id, 'fixed' as const]));
    expect(projectNextStep({ overview: overviewOf({ documents, resolved, fixes }), waiting: null, cull: null })).toBeNull();
  });

  it('suggests a look only with enough photos to suggest one from, and never calls untouched photos ready to export', () => {
    expect(projectNextStep({ overview: overviewOf({ documents: photos(3) }), waiting: null, cull: null })).toEqual({ kind: 'look', count: 3 });
    expect(projectNextStep({ overview: overviewOf({ documents: photos(2) }), waiting: null, cull: null })).toBeNull();
  });
});

describe('todo stage and project card across catalogue states', () => {
  const thirty = photos(30);
  const editedRange = (list: readonly LibraryDocumentRef[], count: number) =>
    Object.fromEntries(list.slice(0, count).map(ref => [ref.id, 'kept' as const]));
  const forty = photos(40);
  const reEdited = thirty.map((ref, index) => index === 0 ? { ...ref, revisionAtAdd: 9 } : ref);
  const twoRejected = thirty.map((ref, index) => index >= 28 ? { ...ref, flag: 'reject' as const } : ref);

  it.each([
    ['nothing edited', { documents: thirty }, 30, '30 photos have no look yet'],
    ['3 of 30 edited', { documents: thirty, states: editedRange(thirty, 3) }, 27, '3 edited · 27 to do'],
    ['11 of 30 edited', { documents: thirty, states: editedRange(thirty, 11) }, 19, '11 edited · 19 to do'],
    ['11 exported', { documents: thirty, states: editedRange(thirty, 11), heads: heads(thirty.slice(0, 11)), receipt: receipt({ total: 11, requested: 11 }) }, 19, '11 edited · 19 to do'],
    ['ten added after 11 exported', { documents: forty, states: editedRange(forty, 11), heads: heads(forty.slice(0, 11)), receipt: receipt({ total: 11, requested: 11 }) }, 29, '11 edited · 29 to do'],
    ['ten added with 3 edited after 11 exported', { documents: forty, states: { ...editedRange(forty, 11), p30: 'kept', p31: 'kept', p32: 'kept' }, heads: heads(forty.slice(0, 11)), receipt: receipt({ total: 11, requested: 11 }) }, 26, '3 photos changed since export'],
    ['one of the exported edited again', { documents: reEdited, states: editedRange(reEdited, 11), heads: heads(thirty.slice(0, 11)), receipt: receipt({ total: 11, requested: 11 }) }, 19, '1 photo changed since export'],
    ['all edited', { documents: thirty, states: editedRange(thirty, 30) }, 0, '30 photos ready to export'],
    ['all exported untouched', { documents: thirty, heads: heads(thirty), receipt: receipt({ total: 30, requested: 30 }) }, 0, null],
    ['two rejected (11 edited)', { documents: twoRejected, states: editedRange(twoRejected, 11) }, 17, '11 edited · 17 to do'],
    ['a photo set to go out as its original (11 edited)', { documents: thirty, states: { ...editedRange(thirty, 11), p11: 'needs-check' }, resolved: { p11: 'fixed' }, fixes: { p11: 'original' } }, 18, '11 edited · 18 to do'],
    ['two chosen originals before export (0 edited, 28 untouched)', { documents: thirty, states: { p0: 'needs-check', p1: 'needs-check' }, resolved: { p0: 'fixed', p1: 'fixed' }, fixes: { p0: 'original', p1: 'original' } }, 28, '28 photos still to do'],
    ['a photo set to go out as its original after 11 exported', { documents: thirty, states: { ...editedRange(thirty, 11), p11: 'needs-check' }, resolved: { p11: 'fixed' }, fixes: { p11: 'original' }, heads: heads(thirty.slice(0, 11)), receipt: receipt({ total: 11, requested: 11 }) }, 18, '1 photo changed since export'],
  ] satisfies [string, Seed & { documents: readonly LibraryDocumentRef[] }, number, string | null][])('%s', (_name, seed, todoCount, expectedCard) => {
    const overview = overviewOf(seed);
    expect(overview.ids.todo.size).toBe(todoCount);
    const step = projectNextStep({ overview, waiting: null, cull: cullOf(seed.documents) });
    expect(step ? projectNextStepWords(step) : null).toBe(expectedCard);
    const shownTodo = searchProjectPhotos(seed.documents, { ...EMPTY_PROJECT_PHOTO_QUERY, lookState: 'stage-todo' }, undefined, undefined, undefined, overview.ids);
    expect(shownTodo.map(ref => ref.id)).toEqual([...overview.ids.todo]);
  });

  it('keeps drafts, needs-check photos, blocked photos and chosen originals out of todo, and splits delivery only when recorded deliveries were edited or checked', () => {
    const docs = photos(6, index => index === 0 ? { source: { kind: 'placeholder', reason: 'remote-handle' } as LibraryDocumentRef['source'] } : {});
    const overview = overviewOf({
      documents: docs,
      states: { p1: 'ready', p2: 'needs-check', p3: 'kept', p4: 'needs-check' },
      resolved: { p1: 'ready', p2: 'fixed', p3: 'kept', p4: 'needs-check' },
      fixes: { p2: 'original' },
    });
    expect([...overview.ids.todo]).toEqual(['p5']);
    const afterEditedExport = overviewOf({ documents: docs, states: { p3: 'kept' }, heads: heads([docs[3]!]), receipt: receipt({ total: 1, requested: 1 }) });
    expect(partitionChangedDelivery([docs[2]!, docs[5]!], afterEditedExport)).toMatchObject({ ready: [], untouched: 2 });
    // Re-editing every previously exported finished photo empties `ids.delivered`, yet keeps untouched photos out of Export Changed.
    const allDeliveredReEdited = docs.map(ref => ref.id === 'p3' ? { ...ref, revisionAtAdd: 9 } : ref);
    const reEditedOverview = overviewOf({ documents: allDeliveredReEdited, states: { p3: 'kept' }, heads: heads([docs[3]!]), receipt: receipt({ total: 1, requested: 1 }) });
    expect(reEditedOverview.ids.delivered.size).toBe(0);
    expect(reEditedOverview.deliveredEditedOnly).toBe(true);
    expect(partitionChangedDelivery([allDeliveredReEdited[3]!, allDeliveredReEdited[5]!], reEditedOverview)).toMatchObject({ ready: [allDeliveredReEdited[3]!], untouched: 1 });
    expect(projectNextStep({ overview: reEditedOverview, waiting: null, cull: null })).toEqual({ kind: 'export-changed', count: 1 });
    const afterUntouchedExport = overviewOf({ documents: docs, heads: heads([docs[5]!]), receipt: receipt({ total: 1, requested: 1 }) });
    expect(partitionChangedDelivery([docs[2]!], afterUntouchedExport)).toMatchObject({ ready: [docs[2]!], untouched: 0 });
  });
});

/** The tile says the step in words and the page's band starts it, so both must name the same one. */
describe('the tile’s next step and the band’s button', () => {
  const documents = photos(6, index => index === 0 ? { flag: 'reject' } : {});
  const some = photos(6);
  const band = (seed: Seed & { documents: readonly LibraryDocumentRef[] }, over: Partial<CatalogueStageInputs> = {}) => {
    const overview = overviewOf(seed);
    const cull = cullOf(seed.documents);
    const step = projectNextStep({ overview, waiting: over.waiting ?? null, cull });
    const kept = [...overview.ids.checked].length;
    const stage = catalogueStage({
      photoCount: seed.documents.length, importing: null, importResult: null, exportRun: null, waiting: null, secondaryWaiting: null,
      cullWaiting: sortingIsNext(overview) ? cull : null, keptCount: kept, canChooseLook: true,
      delivery: seed.receipt ? { when: 'today', summary: 's', changed: seed.heads ? overview.toDeliver : null } : null, ...over,
    });
    return { step: step?.kind, button: stage.primary?.kind };
  };
  it.each([
    ['sorting', { documents }, {}, 'sort', 'waiting'],
    ['no look yet', { documents: some }, {}, 'look', 'open-looks'],
    ['a running look', { documents: some }, { waiting: running }, 'work', 'stop'],
    ['some kept, others to do', { documents, states: { p1: 'kept' } }, {}, 'todo', 'export'],
    ['all chosen kept', { documents, states: Object.fromEntries(documents.slice(1).map(ref => [ref.id, 'kept' as const])) }, {}, 'export', 'export'],
    ['changed since the export', { documents: some, receipt: receipt(), heads: heads(some.slice(0, 4)) }, {}, 'export-changed', 'export-changed'],
    ['a failed export', { documents: some, receipt: receipt({ requested: 4, failed: 2 }), heads: heads(some.slice(0, 4)) }, {}, 'finish-export', 'export-changed'],
    ['all delivered, with rejects left', { documents, receipt: receipt(), heads: heads(documents.slice(1)) }, {}, 'done', 'export'],
  ] satisfies [string, Seed & { documents: readonly LibraryDocumentRef[] }, Partial<CatalogueStageInputs>, string, string][])('%s', (_name, seed, over, step, button) => {
    expect(band(seed, over)).toEqual({ step, button });
  });
});

/** The overview's numbers, the band's line and the tile's bar stand on one page, so no state may set two of them against each other. */
describe('the overview and the band say the same', () => {
  const ready = (count: number): ProjectWaiting => ({ label: `${count.toString()} ready`, readyCount: count, destination: { kind: 'review', jobId: 'j', section: 'ready' } });
  const lines = (seed: Seed & { documents: readonly LibraryDocumentRef[] }) => {
    const overview = overviewOf(seed);
    const lookStates = new Map(Object.entries(seed.states ?? {}));
    const counts = photoDecidedCounts(seed.documents, { lookStates, fixKinds: new Map(Object.entries(seed.fixes ?? {})) });
    const drafts = Object.values({ ...seed.states, ...seed.resolved }).filter(state => state === 'ready').length;
    const stage = catalogueStage({
      photoCount: seed.documents.length, importing: null, importResult: null, exportRun: null, secondaryWaiting: null, cullWaiting: null,
      waiting: drafts > 0 ? ready(drafts) : null, run: drafts > 0 ? { ready: drafts, held: 0, stopping: false, measured: drafts } : null,
      keptCount: counts.kept, originals: counts.originals, leftOut: counts.leftOut,
      exportCount: overview.toDeliver, canChooseLook: true, delivery: null,
    });
    return { overview, counts, edited: overview.ids.edited.size, checked: overview.ids.checked.size, headline: stage.headline, note: stage.secondary };
  };
  const six = photos(6);
  const all = <T,>(state: T, count = 6) => Object.fromEntries(six.slice(0, count).map(ref => [ref.id, state] as const));
  const saved = photos(6, index => index < 2 ? { versions: [version(`v${index.toString()}`)] } : {});
  const rejectedLast = photos(6, index => index === 5 ? { flag: 'reject' } : {});
  it.each([
    ['six drafts, none kept', { documents: six, states: all('ready' as const) }, 0, 0, '6 drafts ready', 'not kept yet'],
    ['drafts over two saved edits', { documents: saved, states: all('ready' as const) }, 2, 0, '6 drafts ready', 'not kept yet'],
    ['two kept, four drafts', { documents: six, states: { ...all('ready' as const), ...all('kept' as const, 2) } }, 2, 2, '4 drafts ready', '2 kept so far'],
    ['one fixed by hand among drafts', { documents: six, states: all('ready' as const), resolved: { p0: 'fixed' }, fixes: { p0: 'by-hand' } }, 1, 1, '5 drafts ready', '1 kept so far'],
    ['all kept', { documents: six, states: all('kept' as const) }, 6, 6, 'All 6 settled', undefined],
    ['four kept', { documents: six, states: all('kept' as const, 4) }, 4, 4, '4 photos kept, not exported yet', undefined],
    ['five kept, one kept and then rejected', { documents: rejectedLast, states: all('kept' as const) }, 5, 5, 'All 6 settled', undefined],
    ['four kept, one of them then left out', { documents: six, states: all('kept' as const, 4), fixes: { p0: 'left-out' } }, 3, 3, '3 photos kept, not exported yet', undefined],
    ['every one an original', { documents: six, states: all('needs-check' as const), resolved: all('fixed' as const), fixes: all('original' as const) }, 0, 6, 'All 6 settled', '6 originals'],
  ] satisfies [string, Seed & { documents: readonly LibraryDocumentRef[] }, number, number, string, string | undefined][])('%s', (_name, seed, edited, checked, headline, note) => {
    const shown = lines(seed);
    expect([shown.edited, shown.checked, shown.headline, shown.note]).toEqual([edited, checked, headline, note]);
  });

  it('holds for every mix of state, answer, flag and saved edit', () => {
    const states = ['none', 'kept', 'ready', 'needs-check'] as const, fixes = [undefined, 'by-hand', 'ask', 'original', 'left-out'] as const;
    let seen = 0;
    for (const state of states) for (const fix of fixes) for (const flag of [undefined, 'reject'] as const) for (const edit of [false, true]) {
      const documents = [photo(0, { ...(flag ? { flag } : {}), ...(edit ? { versions: [version('v')] } : {}) }), photo(1)];
      const { overview, counts } = lines({ documents, states: { p0: state }, ...(fix ? { fixes: { p0: fix }, ...(state === 'kept' ? {} : { resolved: { p0: 'fixed' as const } }) } : {}) });
      const { ids } = overview;
      // What the band calls kept is edited and checked; the originals it counts are checked; a draft alone is neither.
      expect(ids.checked.size).toBe(counts.kept + counts.originals);
      expect(ids.edited.size).toBeGreaterThanOrEqual(counts.kept);
      if (!edit) expect(ids.edited.size).toBe(counts.kept);
      seen += 1;
    }
    expect(seen).toBe(80);
  });

  it('an untouched reject is not settled, so the suggested look keeps its place', () => {
    expect(photoDecidedCounts(rejectedLast, { lookStates: new Map(), fixKinds: new Map() })).toEqual({ kept: 0, originals: 0, leftOut: 0 });
  });
});
