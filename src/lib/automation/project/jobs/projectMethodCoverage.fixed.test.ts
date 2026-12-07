import { describe, expect, it } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { readProjectMethodCoverage, readProjectPhotoLookStates } from './projectMethodCoverage';
import {
  projectMethodFixHead, resolveFixedLookStates, reviewedExportKeepsRequest, validFixedPhotoIds, withoutFixedPhotos,
  type ProjectMethodFix,
} from './projectMethodFixedPhotos';
import { keepProjectMethodResults } from './projectMethodKeep';
import { methodJobTestSetup } from './projectMethodTestFixtures';

/** A person's own edit and Save: a new head with the run's head archived on the version shelf. */
function editByHand(ref: LibraryDocumentRef, head: string): void {
  const previous = ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : 'none';
  ref.versions = [...(ref.versions ?? []), { id: `${head}-version`, tileDocumentId: previous, savedAt: 50, estimatedBytes: 8, revisionAtSave: 1 }];
  ref.source = { kind: 'snapshot', tileDocumentId: head, fidelity: 'editable' };
}

function fixFor(ref: LibraryDocumentRef, ordinal: number, recordedHead = projectMethodFixHead(ref)!): ProjectMethodFix {
  return { jobId: 'method-job', ordinal, documentRefId: ref.id, kind: 'by-hand', recordedHead, fixedHead: projectMethodFixHead(ref)!, decidedAt: 60 };
}

async function settledProject() {
  const setup = await methodJobTestSetup();
  await setup.coordinator.runNext();
  return setup;
}

describe('fixed photos over the saved look ledgers', () => {
  it('reads exactly as main when the project has no fixes', async () => {
    const { project, database, version } = await settledProject();
    const fixed = validFixedPhotoIds(project.documents, []);
    const states = await readProjectPhotoLookStates(project, database);
    const coverage = await readProjectMethodCoverage(project, [version.methodId], database);
    project.documents.push({ ...project.documents[0]!, id: 'new-import' });
    const withNew = await readProjectMethodCoverage(project, [version.methodId], database);
    expect(fixed.size).toBe(0);
    expect(resolveFixedLookStates(states, fixed)).toBe(states);
    expect(withoutFixedPhotos(coverage, fixed)).toBe(coverage);
    expect(withoutFixedPhotos(withNew, fixed)).toBe(withNew);
    expect(resolveFixedLookStates(states, fixed)).toEqual(await readProjectPhotoLookStates(project, database));
    // A fix whose photo changed again is no fix at all.
    const stale = fixFor(project.documents[1]!, 1);
    editByHand(project.documents[1]!, 'edited-again');
    expect(validFixedPhotoIds(project.documents, [stale]).size).toBe(0);
  });

  it('reads a hand-fixed photo as fixed and leaves it out of the waiting photos', async () => {
    const { project, database, version, publication } = await settledProject();
    expect(await keepProjectMethodResults('method-job', [0], { database, ...publication })).toEqual(['kept']);
    const [kept, ready] = project.documents as [LibraryDocumentRef, LibraryDocumentRef, LibraryDocumentRef];
    const runHead = projectMethodFixHead(ready)!;
    editByHand(ready, 'fixed-by-hand');

    const states = await readProjectPhotoLookStates(project, database);
    const coverage = await readProjectMethodCoverage(project, [version.methodId], database);
    // Main reads the changed photo as untouched and waiting for the look again.
    expect(states.get(ready.id)).toBeUndefined();
    expect(coverage.get(version.methodId)?.newPhotoIds).toContain(ready.id);

    const fixes = [fixFor(ready, 1, runHead), fixFor(kept, 0)];
    const fixed = validFixedPhotoIds(project.documents, fixes);
    expect(fixed).toEqual(new Set([ready.id, kept.id]));
    const resolved = resolveFixedLookStates(states, fixed);
    expect(resolved.get(ready.id)).toBe('fixed');
    expect(resolved.get(kept.id)).toBe('kept');
    expect([...resolved].filter(([id]) => id !== ready.id)).toEqual([...states]);
    const scoped = withoutFixedPhotos(coverage, fixed).get(version.methodId)!;
    expect(scoped.newPhotoIds).not.toContain(ready.id);
    expect(scoped).toEqual({ ...coverage.get(version.methodId)!, newPhotoIds: coverage.get(version.methodId)!.newPhotoIds.filter(id => id !== ready.id) });

    // Editing the photo again makes it waiting again until a new fix is recorded.
    const edited: LibraryProject = { ...project, documents: project.documents.map(ref => ref.id === ready.id ? { ...ref, revisionAtAdd: 2 } : ref) };
    expect(validFixedPhotoIds(edited.documents, fixes)).toEqual(new Set([kept.id]));
  });
});

describe('a reviewed kept-look export with fixed photos', () => {
  const [a, b, f, g] = ['a', 'b', 'f', 'g'].map(id => ({ id }));
  it('matches exactly as before when nothing is fixed', () => {
    for (const fixed of [undefined, new Set<string>()]) {
      expect(reviewedExportKeepsRequest([a, b], [a, b], fixed)).toBe(true);
      expect(reviewedExportKeepsRequest([a, b], [b, a], fixed)).toBe(false);
      expect(reviewedExportKeepsRequest([a, b], [a], fixed)).toBe(false);
      expect(reviewedExportKeepsRequest([a, b], [a, b, f], fixed)).toBe(false);
      expect(reviewedExportKeepsRequest([a, b], [a, { id: 'b' }], fixed)).toBe(false);
    }
  });
  it('allows only distinct fixed photos after the requested ones', () => {
    const fixed = new Set(['f', 'g', 'a']);
    expect(reviewedExportKeepsRequest([a, b], [a, b, f, g], fixed)).toBe(true);
    expect(reviewedExportKeepsRequest([a, b], [f, a, b], fixed)).toBe(false);
    expect(reviewedExportKeepsRequest([a, b], [a, b, f, f], fixed)).toBe(false);
    expect(reviewedExportKeepsRequest([a, b], [a, b, a], fixed)).toBe(false);
    expect(reviewedExportKeepsRequest([a, b], [a, b, { id: 'x' }], fixed)).toBe(false);
  });
});
