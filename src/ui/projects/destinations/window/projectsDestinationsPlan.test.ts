import { describe, expect, it, vi } from 'vitest';

import { DESTINATION_STARTERS, type ProjectDestination } from '@/lib/library/deliverables/destination';
import type { DeliveryRow } from '@/lib/library/deliverables/deliveryState';
import type { ProjectDeliveries } from '@/lib/library/deliverables/deliveryStore';
import { NO_PHOTO_DECISIONS } from '@/lib/library/deliverables/photoStanding';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import {
  buildProjectsReplacePlan,
  combinedDeliveryReportAsDeliveryReport,
  combinedExportedCount,
  planProjectDeliveries,
  projectAgreedMap,
  runProjectsDestinationsExport,
} from './projectsDestinationsPlan';

const photo = (id: string, title = 'IMG_0001'): LibraryDocumentRef => ({
  id, title, width: 3000, height: 2000, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `v-${id}`, fidelity: 'editable' },
} as LibraryDocumentRef);

const makeProject = (id: string, name: string, docs: readonly LibraryDocumentRef[]): LibraryProject => ({
  id, name, createdAt: 100, updatedAt: 100, documents: [...docs],
});

const destination = (projectId: string, id: string, name: string): ProjectDestination => ({
  v: 1, projectId, projectCreatedAt: 100, id, name,
  recipe: { ...DESTINATION_STARTERS.email, nameTemplate: '{title}' },
  createdAt: 1, updatedAt: 1,
});

const emptyDeliveries = (): ProjectDeliveries => ({ destinations: [], deliveries: new Map(), choices: new Map() });
const deliveriesOf = (...destinations: ProjectDestination[]): ProjectDeliveries => ({
  destinations, deliveries: new Map(), choices: new Map(),
});

interface FakeDir {
  readonly handle: FileSystemDirectoryHandle;
  readonly children: Map<string, FakeDir>;
}

function fakeDirectory(name: string): FakeDir {
  const children = new Map<string, FakeDir>();
  const handle = {
    kind: 'directory' as const,
    name,
    getDirectoryHandle: vi.fn(async (childName: string) => {
      let child = children.get(childName);
      if (!child) {
        child = fakeDirectory(childName);
        children.set(childName, child);
      }
      return child.handle;
    }),
  } as unknown as FileSystemDirectoryHandle;
  return { handle, children };
}

describe('multi-project Export to Destinations', () => {
  it('gives each project its own folder, names and leaves out projects without destinations, and combines one report', async () => {
    const alder = makeProject('p-alder', 'Alder', [photo('a1', 'IMG_0001')]);
    const birch = makeProject('p-birch', 'Birch', [photo('b1', 'IMG_0001')]);
    const cedar = makeProject('p-cedar', 'Cedar', [photo('c1', 'IMG_0001')]);
    const dogwood = makeProject('p-dogwood', 'Dogwood', [photo('d1', 'IMG_0001')]);
    const byId = new Map<string, ProjectDeliveries>([
      [alder.id, deliveriesOf(destination(alder.id, 'alder-email', 'Email'))],
      [birch.id, deliveriesOf(destination(birch.id, 'birch-email', 'Email'), destination(birch.id, 'birch-shop', 'Web Shop'))],
      [cedar.id, emptyDeliveries()],
      [dogwood.id, emptyDeliveries()],
    ]);

    const plan = await planProjectDeliveries([alder, birch, cedar, dogwood], {
      readDeliveries: async project => byId.get(project.id) ?? emptyDeliveries(),
      readDecisions: async () => NO_PHOTO_DECISIONS,
      readAccess: async () => new Map(),
      readFileTimes: async () => new Map(),
      unsavedIdsOf: () => new Set(),
      signal: new AbortController().signal,
    });

    expect(plan.ready.map(entry => [entry.project.name, entry.folderName, entry.files])).toEqual([
      ['Alder', 'Alder', 1],
      ['Birch', 'Birch', 2],
    ]);
    expect(plan.skipped.map(entry => [entry.project.name, entry.reason])).toEqual([
      ['Cedar', 'no-destinations'],
      ['Dogwood', 'no-destinations'],
    ]);

    const replacePlan = buildProjectsReplacePlan(plan.ready, { conflictPolicy: 'replace', now: new Date(2026, 0, 5) });
    expect(replacePlan?.presetRuns?.map(run => [run.folderName, run.names.map(entry => entry.fileName)])).toEqual([
      ['Alder', ['IMG_0001.jpg']],
      ['Birch/Email', ['IMG_0001.jpg']],
      ['Birch/Web Shop', ['IMG_0001.jpg']],
    ]);
    expect([...projectAgreedMap(new Map([['Alder/IMG_0001.jpg', 'sha-a'], ['Birch/Email/IMG_0001.jpg', 'sha-b']]), 'Birch')]).toEqual([
      ['Email/IMG_0001.jpg', 'sha-b'],
    ]);

    const root = fakeDirectory('Handover');
    const recorded: DeliveryRow[] = [];
    const perProjectTargets: string[] = [];
    const report = await runProjectsDestinationsExport({
      plan,
      to: { kind: 'folder', directory: root.handle },
      conflictPolicy: 'replace',
      now: new Date(2026, 0, 5),
      store: { record: async rows => { recorded.push(...rows); } },
      isStopped: () => false,
      runExport: async exportInput => {
        if (exportInput.destination.kind === 'folder') perProjectTargets.push(exportInput.destination.directory.name);
        const runs = exportInput.presetRuns ?? [{ folderName: '', refs: exportInput.refs, names: exportInput.names }];
        const settled = runs.map((run, index) => {
          const refs = run.refs ?? exportInput.refs;
          const ids = refs.map(ref => ref.id);
          exportInput.onPartDelivered?.({ index, receiptId: `r-${exportInput.project.id}`, via: 'folder', photoIds: ids });
          return {
            index,
            delivered: ids,
            names: new Map(run.names.map(entry => [entry.id, entry.fileName])),
            problems: new Map<string, string>(),
            overCap: new Set<string>(),
          };
        });
        exportInput.onPartsSettled?.(settled);
      },
    });

    // Two customers with IMG_0001 under Replace write into separate project folders and never overwrite each other.
    expect(perProjectTargets).toEqual(['Alder', 'Birch']);
    expect([...root.children.keys()]).toEqual(['Alder', 'Birch']);
    expect(recorded.map(row => [row.projectId, row.destinationId, row.photoId])).toEqual([
      ['p-alder', 'alder-email', 'a1'],
      ['p-birch', 'birch-email', 'b1'],
      ['p-birch', 'birch-shop', 'b1'],
    ]);
    expect(combinedExportedCount(report)).toBe(3);
    expect(report.skipped.map(entry => entry.project.name)).toEqual(['Cedar', 'Dogwood']);
    const flat = combinedDeliveryReportAsDeliveryReport(report);
    expect(flat.sections.map(section => [section.name, section.rows.map(row => row.file)])).toEqual([
      ['Alder — Email', ['Alder/IMG_0001.jpg']],
      ['Birch — Email', ['Birch/Email/IMG_0001.jpg']],
      ['Birch — Web Shop', ['Birch/Web Shop/IMG_0001.jpg']],
    ]);
  });

  it('stops cleanly between projects and leaves remaining projects marked not reached', async () => {
    const alder = makeProject('p-alder', 'Alder', [photo('a1', 'IMG_0001')]);
    const birch = makeProject('p-birch', 'Birch', [photo('b1', 'IMG_0001')]);
    const plan = await planProjectDeliveries([alder, birch], {
      readDeliveries: async project => deliveriesOf(destination(project.id, `${project.id}-email`, 'Email')),
      readDecisions: async () => NO_PHOTO_DECISIONS,
      readAccess: async () => new Map(),
      readFileTimes: async () => new Map(),
      unsavedIdsOf: () => new Set(),
      signal: new AbortController().signal,
    });

    const root = fakeDirectory('Handover');
    let stopped = false;
    const ran: string[] = [];
    const report = await runProjectsDestinationsExport({
      plan,
      to: { kind: 'folder', directory: root.handle },
      conflictPolicy: 'keep-both',
      store: { record: async () => undefined },
      isStopped: () => stopped,
      runExport: async exportInput => {
        ran.push(exportInput.project.id);
        exportInput.onPartsSettled?.([{
          index: 0,
          delivered: exportInput.refs.map(ref => ref.id),
          names: new Map(exportInput.names.map(entry => [entry.id, entry.fileName])),
          problems: new Map(),
          overCap: new Set(),
        }]);
        stopped = true;
      },
    });

    expect(ran).toEqual(['p-alder']);
    expect(report.stopped).toBe(true);
    expect(report.projectReports[1]!.report.sections[0]!.rows[0]).toMatchObject({ outcome: 'not-reached' });
  });

  it('names a project whose export breaks and still exports the next one', async () => {
    const alder = makeProject('p-alder', 'Alder', [photo('a1', 'IMG_0001')]);
    const birch = makeProject('p-birch', 'Birch', [photo('b1', 'IMG_0001')]);
    const plan = await planProjectDeliveries([alder, birch], {
      readDeliveries: async project => deliveriesOf(destination(project.id, `${project.id}-email`, 'Email')),
      readDecisions: async () => NO_PHOTO_DECISIONS,
      readAccess: async () => new Map(),
      readFileTimes: async () => new Map(),
      unsavedIdsOf: () => new Set(),
      signal: new AbortController().signal,
    });
    const settled: string[] = [];
    const report = await runProjectsDestinationsExport({
      plan,
      to: { kind: 'folder', directory: fakeDirectory('Handover').handle },
      conflictPolicy: 'keep-both',
      store: { record: async () => undefined },
      isStopped: () => false,
      onProjectSettled: (id, _exported, status) => { settled.push(`${id} ${status}`); },
      runExport: async exportInput => {
        if (exportInput.project.id === 'p-alder') throw new Error('The drive went away.');
        exportInput.onPartsSettled?.([{
          index: 0, delivered: ['b1'], names: new Map([['b1', 'IMG_0001.jpg']]), problems: new Map(), overCap: new Set(),
        }]);
      },
    });
    expect(settled).toEqual(['p-alder failed', 'p-birch done']);
    expect(report.projectReports[0]!.report.sections[0]!.rows[0]).toMatchObject({ outcome: 'problem' });
    expect(combinedExportedCount(report)).toBe(1);
  });
});
