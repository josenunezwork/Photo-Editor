import { describe, expect, it } from 'vitest';

import type { ProjectMethodFixKind, ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { diffProjectDeliveryState, photoDeliveryHeadWitness, type ProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import type { ProjectExportReceipt } from '@/lib/library/projectExportActivity';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { projectCardDocumentSummary } from '@/ui/projects/browserModel';
import { photoDecidedCounts } from '@/ui/projects/overview/photoDecided';
import { partitionChangedDelivery, projectOverview, sortingIsNext, type ProjectOverviewInput } from '@/ui/projects/overview/projectOverview';
import { projectDeliveryDiffDocuments } from '@/ui/projects/projectDeliverableDocuments';
import { projectCullWaiting, resolveProjectWaitingPair } from '@/ui/projects/projectWaitingModel';
import { catalogueHeaderLooksFills, catalogueStage, projectStatusBandFillsPrimary, projectStatusBandOffersExport } from './catalogueStage';
import { PROJECT_STATUS_BAND_COPY } from './projectStatusBandCopy';

const photo = (index: number, over: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef => ({
  id: `p${index.toString()}`, title: `IMG_${(4001 + index).toString()}.jpg`, width: 1000, height: 1000, layerCount: 1, thumbnail: null,
  source: { kind: 'snapshot', tileDocumentId: `tile-${index.toString()}` }, addedAt: 1, ...over,
});
const photos = (count: number, over: (index: number) => Partial<LibraryDocumentRef> = () => ({})) =>
  Array.from({ length: count }, (_, index) => photo(index, over(index)));
const receipt = (over: Partial<ProjectExportReceipt> = {}): ProjectExportReceipt => ({
  id: 'r', projectId: 'p', projectCreatedAt: 1, at: 10, delivery: 'zip', total: 11, requested: 11, failed: 0, unrequested: 0, outcome: 'completed', ...over,
});
const heads = (delivered: readonly LibraryDocumentRef[]): ProjectDeliveryHeads => ({
  projectId: 'p', projectCreatedAt: 1, receiptId: 'r', at: 10,
  heads: Object.fromEntries(delivered.map(ref => [ref.id, photoDeliveryHeadWitness(ref)])),
});

type Seed = Partial<Omit<ProjectOverviewInput, 'lookStates' | 'resolvedStates' | 'fixKinds'>> & {
  readonly documents: readonly LibraryDocumentRef[];
  readonly states?: Readonly<Record<string, ProjectPhotoLookState>>;
  readonly resolved?: Readonly<Record<string, ProjectPhotoResolvedLookState>>;
  readonly fixes?: Readonly<Record<string, ProjectMethodFixKind>>;
};

function evaluate(seed: Seed) {
  const lookStates = new Map(Object.entries(seed.states ?? {}));
  const resolvedStates = new Map(Object.entries({ ...seed.states, ...seed.resolved }));
  const fixKinds = new Map(Object.entries(seed.fixes ?? {}));
  const overview = projectOverview({
    documents: seed.documents, lookStates, resolvedStates, fixKinds,
    looksKnown: true, receipt: seed.receipt ?? null, heads: seed.heads ?? null,
  });
  const counts = photoDecidedCounts(seed.documents, { lookStates, fixKinds });
  const cull = projectCullWaiting(projectCardDocumentSummary(seed.documents), seed.documents.length);
  const changed = seed.heads
    ? diffProjectDeliveryState(projectDeliveryDiffDocuments(seed.documents, { lookStates, fixKinds }, seed.heads), seed.heads).changedOrNew
    : null;
  const split = changed ? partitionChangedDelivery(changed, overview) : null;
  const originalsToSend = changed
    ? changed.filter(ref => seed.heads?.heads[ref.id] === undefined && fixKinds.get(ref.id) === 'original').length
    : 0;
  const stage = catalogueStage({
    photoCount: seed.documents.length,
    importing: null,
    importResult: null,
    exportRun: null,
    waiting: null,
    secondaryWaiting: null,
    cullWaiting: sortingIsNext(overview) ? cull : null,
    keptCount: counts.kept,
    originals: counts.originals,
    leftOut: counts.leftOut,
    canChooseLook: true,
    delivery: seed.receipt ? {
      when: 'Just now',
      summary: 'ZIP sent to Downloads',
      changed: changed?.length ?? null,
      originalsToSend,
      ...(split?.untouched ? { untouched: split.untouched } : {}),
    } : null,
  });
  return { overview, stage, readyToExport: split?.ready ?? [] };
}

describe('catalogueStage: a change kept in the editor and not saved in the project', () => {
  const base = { photoCount: 24, run: null, importStatus: null, importResult: null, exportRun: null, waiting: null, secondaryWaiting: null, cullWaiting: null,
    keptCount: 23, originals: 0, leftOut: 0, canChooseLook: true } as const;
  it('never says there are no changes, and names it beside the ones that are saved', () => {
    const line = (changed: number, unsaved?: number) => catalogueStage({ ...base,
      delivery: { when: 'Just now', summary: '24 photos', changed, ...(unsaved ? { unsaved } : {}) } }).secondary;
    expect(line(0)).toBe(PROJECT_STATUS_BAND_COPY.upToDate);
    expect(line(0, 1)).toBe(PROJECT_STATUS_BAND_COPY.unsavedSince(1));
    expect(line(2, 1)).toContain(PROJECT_STATUS_BAND_COPY.unsavedToo(1));
  });
});

describe('catalogueStage: untouched todo photos vs changed-since-export', () => {
  const thirty = photos(30);
  const forty = photos(40);
  const kept = (list: readonly LibraryDocumentRef[], count: number) =>
    Object.fromEntries(list.slice(0, count).map(ref => [ref.id, 'kept' as const]));
  const reEdited = thirty.map((ref, index) => index === 0 ? { ...ref, revisionAtAdd: 9 } : ref);
  const allExportedReEdited = thirty.map((ref, index) => index < 2 ? { ...ref, revisionAtAdd: 9 } : ref);
  const twoRejected = thirty.map((ref, index) => index >= 28 ? { ...ref, flag: 'reject' as const } : ref);

  it.each([
    ['nothing edited', { documents: thirty }, 'No look yet', 'open-looks', 'Looks…', 0],
    ['3 of 30 edited', { documents: thirty, states: kept(thirty, 3) }, '3 photos kept, not exported yet', 'export', 'Export Photos…', 0],
    ['11 of 30 edited', { documents: thirty, states: kept(thirty, 11) }, '11 photos kept, not exported yet', 'export', 'Export Photos…', 0],
    ['11 exported (19 untouched left out)', { documents: thirty, states: kept(thirty, 11), heads: heads(thirty.slice(0, 11)), receipt: receipt() }, '19 photos still to do', 'show-todo', 'Show Them', 0],
    ['ten untouched added after 11 exported', { documents: forty, states: kept(forty, 11), heads: heads(forty.slice(0, 11)), receipt: receipt() }, '29 photos still to do', 'show-todo', 'Show Them', 0],
    ['ten added with 3 edited after 11 exported', { documents: forty, states: { ...kept(forty, 11), p30: 'kept', p31: 'kept', p32: 'kept' }, heads: heads(forty.slice(0, 11)), receipt: receipt() }, '3 photos changed since export · 26 still to do', 'export-changed', 'Export 3 Changed…', 3],
    ['one of the exported edited again', { documents: reEdited, states: kept(reEdited, 11), heads: heads(thirty.slice(0, 11)), receipt: receipt() }, '1 photo changed since export · 19 still to do', 'export-changed', 'Export 1 Changed…', 1],
    ['every exported finished photo edited again', { documents: allExportedReEdited, states: kept(allExportedReEdited, 2), heads: heads(thirty.slice(0, 2)), receipt: receipt({ total: 2, requested: 2 }) }, '2 photos changed since export · 28 still to do', 'export-changed', 'Export 2 Changed…', 2],
    ['all edited', { documents: thirty, states: kept(thirty, 30) }, 'All 30 settled', 'export', 'Export Photos…', 0],
    ['all exported untouched', { documents: thirty, heads: heads(thirty), receipt: receipt({ total: 30, requested: 30 }) }, 'Last export · Just now · ZIP sent to Downloads', 'export', 'Export Again…', 0],
    ['untouched export with 2 new untouched added stays unchanged', { documents: photos(32), heads: heads(thirty), receipt: receipt({ total: 30, requested: 30 }) }, '2 photos changed or new since the last export', 'export-changed', 'Export 2 Changed…', 2],
    ['two rejected (11 exported)', { documents: twoRejected, states: kept(twoRejected, 11), heads: heads(twoRejected.slice(0, 11)), receipt: receipt() }, '17 photos still to do', 'show-todo', 'Show Them', 0],
    ['a photo set to go out as its original after 11 exported', { documents: thirty, states: { ...kept(thirty, 11), p11: 'needs-check' }, resolved: { p11: 'fixed' }, fixes: { p11: 'original' }, heads: heads(thirty.slice(0, 11)), receipt: receipt() }, '1 original you chose, not exported yet · 18 still to do', 'export-changed', 'Export 1 Changed…', 1],
  ] satisfies [string, Seed, string, string, string, number][])('%s', (_name, seed, headline, primaryKind, primaryLabel, exportCount) => {
    const { stage, readyToExport } = evaluate(seed);
    expect(stage.headline).toBe(headline);
    expect(stage.primary?.kind).toBe(primaryKind);
    expect(stage.primary?.label).toBe(primaryLabel);
    if (stage.primary?.kind === 'export-changed') {
      expect(stage.primary.count).toBe(exportCount);
      expect(readyToExport).toHaveLength(exportCount);
    }
    if (stage.primary?.kind === 'show-todo') {
      expect(projectStatusBandOffersExport(stage)).toBe(true);
      expect(projectStatusBandFillsPrimary(stage)).toBe(false);
      expect(readyToExport).toHaveLength(0);
    }
  });
});

describe('catalogueStage: photos added while others still need the person', () => {
  type Waiting = NonNullable<Parameters<typeof catalogueStage>[0]['waiting']>;
  const review = (section: 'ready' | 'checks', label: string, readyCount?: number): Waiting => ({ label, destination: { kind: 'review', jobId: 'j', section }, ...(readyCount ? { readyCount } : {}) });
  const added: Waiting = { label: '6 new photos', destination: { kind: 'new-photos', photoIds: ['a', 'b', 'c', 'd', 'e', 'f'], signature: 's', arrivals: true } };
  const checks = review('checks', '2 need a check');
  const stageWith = (reviewWaiting: Waiting, visibleNewWaiting: Waiting | null, ready = 0) => catalogueStage({
    photoCount: 12, importing: null, importResult: null, exportRun: null, cullWaiting: null, keptCount: 0, canChooseLook: true, delivery: null,
    ...resolveProjectWaitingPair({ reviewWaiting, secondaryReviewWaiting: checks, staleWaiting: null, visibleNewWaiting }),
    needYou: 2, setAside: 1, run: { ready, held: 2, measured: ready, stopping: false },
  });

  it('offers the look for the added photos once the other results are kept or set aside', () => {
    const aside = stageWith(review('ready', '1 set aside'), added);
    expect(aside.primary).toMatchObject({ kind: 'waiting', waiting: added });
    expect(aside.secondary).toBe('2 need a check');
    expect(catalogueHeaderLooksFills(aside)).toBe(false);
    // Results still to keep come first, as before; with nothing added there is nothing to press.
    expect(stageWith(review('ready', '3 ready', 3), added, 3).primary).toMatchObject({ kind: 'keep-ready' });
    expect(stageWith(review('ready', '1 set aside'), null).primary).toBeUndefined();
  });
});
