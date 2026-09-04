import { describe, expect, it, vi } from 'vitest';

import { MAX_DOCUMENT_VERSIONS } from '@/lib/library/libraryDb';
import type {
  LibraryDocumentRef,
  LibraryDocumentVersion,
  LibraryProject,
} from '@/lib/library/types';
import { createBlankDocument } from '@/model/Document';

import {
  mintAgentRunLibraryTargetRestorePointV1,
  mintAgentRunRestorePointV1,
  type MintAgentRunLibraryTargetRestorePointDepsV1,
  type MintAgentRunRestorePointDepsV1,
} from './agentRunRestorePointMint';

const PROJECT_ID = 'library-project-1111';
const REF_ID = 'library-doc-ref-2222';

function makeRef(overrides: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return {
    id: REF_ID,
    title: 'Sunset master',
    width: 2000,
    height: 1500,
    layerCount: 4,
    thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: 'library-doc-old-head' },
    addedAt: 1,
    ...overrides,
  };
}

function makeProject(ref: LibraryDocumentRef): LibraryProject {
  return {
    id: PROJECT_ID,
    name: 'Portfolio',
    createdAt: 1,
    updatedAt: 1,
    documents: [ref],
  };
}

function makeVersion(ordinal: number): LibraryDocumentVersion {
  return {
    id: `library-doc-version-${ordinal}`,
    tileDocumentId: `library-doc-tile-${ordinal}`,
    savedAt: ordinal,
    estimatedBytes: 100,
    revisionAtSave: ordinal,
  };
}

function makeDeps(
  overrides: Partial<MintAgentRunRestorePointDepsV1> = {},
): MintAgentRunRestorePointDepsV1 & {
  readonly captureSpy: ReturnType<typeof vi.fn>;
  readonly pushSpy: ReturnType<typeof vi.fn>;
} {
  const document = createBlankDocument(2000, 1500, 'Sunset master');
  const captureSpy = vi.fn(async () => ({
    tileDocumentId: 'library-doc-fresh-capture',
    estimatedBytes: 12_000_000,
    fidelity: 'editable' as const,
  }));
  const pushSpy = vi.fn(async () => ({
    status: 'changed' as const,
    project: makeProject(makeRef()),
  }));
  const deps: MintAgentRunRestorePointDepsV1 = {
    document,
    findLink: () => ({ projectId: PROJECT_ID, refId: REF_ID }),
    readProjects: () => [makeProject(makeRef())],
    assessCapacity: vi.fn(async () => ({
      decision: 'save-requested',
    })) as unknown as MintAgentRunRestorePointDepsV1['assessCapacity'],
    capture: captureSpy as unknown as MintAgentRunRestorePointDepsV1['capture'],
    pushVersion: pushSpy as unknown as MintAgentRunRestorePointDepsV1['pushVersion'],
    now: () => 1_724_800_000_000,
    ...overrides,
  };
  return { ...deps, captureSpy, pushSpy };
}

describe('mintAgentRunRestorePointV1', () => {
  it('mints a record from the write-back ids and the exact document facts', async () => {
    const deps = makeDeps();
    const result = await mintAgentRunRestorePointV1(deps);
    expect(result).toEqual({
      status: 'minted',
      point: {
        version: 'agent-run-restore-point-v1',
        projectId: PROJECT_ID,
        refId: REF_ID,
        tileDocumentId: 'library-doc-fresh-capture',
        capturedAt: 1_724_800_000_000,
        revisionAtCapture: deps.document.revision,
        fidelity: 'editable',
      },
    });
    // The write carried the ref's EXISTING title — the mint never renames the
    // operator's document — plus the live document's facts.
    expect(deps.pushSpy).toHaveBeenCalledExactlyOnceWith(PROJECT_ID, REF_ID, {
      tileDocumentId: 'library-doc-fresh-capture',
      estimatedBytes: 12_000_000,
      fidelity: 'editable',
      title: 'Sunset master',
      width: 2000,
      height: 1500,
      layerCount: deps.document.layers.length,
      revision: deps.document.revision,
    });
    // The capture is fenced on the exact document object and revision.
    expect(deps.captureSpy).toHaveBeenCalledExactlyOnceWith('editable', {
      documentId: deps.document.id,
      expectedDocument: deps.document,
      expectedRevision: deps.document.revision,
    });
  });

  it('stores the fidelity that came back, never the one requested', async () => {
    const deps = makeDeps();
    deps.captureSpy.mockResolvedValueOnce({
      tileDocumentId: 'library-doc-fresh-capture',
      estimatedBytes: 1,
      fidelity: 'flattened' as const,
    });
    const result = await mintAgentRunRestorePointV1(deps);
    if (result.status !== 'minted') throw new Error('expected minted');
    expect(result.point.fidelity).toBe('flattened');
  });

  it('refuses document-not-in-library for an unlinked document, touching nothing', async () => {
    const deps = makeDeps({ findLink: () => undefined });
    expect(await mintAgentRunRestorePointV1(deps)).toEqual({
      status: 'refused',
      reason: 'document-not-in-library',
    });
    expect(deps.captureSpy).not.toHaveBeenCalled();
    expect(deps.pushSpy).not.toHaveBeenCalled();
  });

  it('refuses document-source-not-snapshot for a missing project, missing ref, or handle ref', async () => {
    const handleRef = makeRef({
      source: { kind: 'handle', handle: {} as unknown as FileSystemFileHandle },
    });
    for (const readProjects of [
      () => [] as readonly LibraryProject[],
      () => [makeProject(makeRef({ id: 'some-other-ref' }))],
      () => [makeProject(handleRef)],
    ]) {
      const deps = makeDeps({ readProjects });
      expect(await mintAgentRunRestorePointV1(deps)).toEqual({
        status: 'refused',
        reason: 'document-source-not-snapshot',
      });
      expect(deps.captureSpy).not.toHaveBeenCalled();
      expect(deps.pushSpy).not.toHaveBeenCalled();
    }
  });

  it('refuses version-slots-full at the cap and provably never calls pushVersion', async () => {
    const fullRef = makeRef({
      versions: Array.from({ length: MAX_DOCUMENT_VERSIONS }, (_, index) => makeVersion(index)),
    });
    const deps = makeDeps({ readProjects: () => [makeProject(fullRef)] });
    const result = await mintAgentRunRestorePointV1(deps);
    // The zero-call spies, not the result shape, are the guarantee — asserted
    // FIRST so a mutated guard cannot hide behind the earlier result mismatch:
    // zero calls means `pushProjectDocumentVersion` could not have evicted the
    // operator's oldest saved version, and the capture never even started.
    expect(deps.pushSpy).toHaveBeenCalledTimes(0);
    expect(deps.captureSpy).toHaveBeenCalledTimes(0);
    expect(result).toEqual({ status: 'refused', reason: 'version-slots-full' });
  });

  it('mints normally one slot under the cap', async () => {
    const nearFullRef = makeRef({
      versions: Array.from({ length: MAX_DOCUMENT_VERSIONS - 1 }, (_, index) => makeVersion(index)),
    });
    const deps = makeDeps({ readProjects: () => [makeProject(nearFullRef)] });
    const result = await mintAgentRunRestorePointV1(deps);
    expect(result.status).toBe('minted');
  });

  it.each(['offer-flattened', 'blocked', 'storage-unavailable'] as const)(
    'refuses snapshot-capacity-unavailable on %s and never calls capture',
    async (decision) => {
      const deps = makeDeps({
        assessCapacity: vi.fn(async () => ({
          decision,
        })) as unknown as MintAgentRunRestorePointDepsV1['assessCapacity'],
      });
      const result = await mintAgentRunRestorePointV1(deps);
      // `offer-flattened` in particular: the mint must NOT silently downgrade
      // to a flattened capture — the zero-call spies prove it did not, and
      // they are asserted FIRST so a downgrade cannot hide behind the result
      // mismatch.
      expect(deps.captureSpy).toHaveBeenCalledTimes(0);
      expect(deps.pushSpy).toHaveBeenCalledTimes(0);
      expect(result).toEqual({
        status: 'refused',
        reason: 'snapshot-capacity-unavailable',
      });
    },
  );

  it('refuses snapshot-capacity-unavailable when the capacity probe itself throws', async () => {
    const deps = makeDeps({
      assessCapacity: vi.fn(async () => {
        throw new Error('idb exploded');
      }) as unknown as MintAgentRunRestorePointDepsV1['assessCapacity'],
    });
    expect(await mintAgentRunRestorePointV1(deps)).toEqual({
      status: 'refused',
      reason: 'snapshot-capacity-unavailable',
    });
    expect(deps.captureSpy).toHaveBeenCalledTimes(0);
  });

  it('refuses capture-failed when the fenced capture throws, and never writes', async () => {
    const deps = makeDeps();
    deps.captureSpy.mockRejectedValueOnce(
      new Error('The document changed while the Library snapshot was being captured.'),
    );
    expect(await mintAgentRunRestorePointV1(deps)).toEqual({
      status: 'refused',
      reason: 'capture-failed',
    });
    expect(deps.pushSpy).toHaveBeenCalledTimes(0);
  });

  it('refuses library-write-refused on a no-op or missing mutation result', async () => {
    for (const mutation of [
      { status: 'no-op' as const, project: makeProject(makeRef()) },
      { status: 'missing' as const },
    ]) {
      const deps = makeDeps();
      deps.pushSpy.mockResolvedValueOnce(mutation as never);
      // A point recorded on a no-op would point at an orphan tile that
      // tile-integrity reconciliation later reaps; the mint must refuse.
      expect(await mintAgentRunRestorePointV1(deps)).toEqual({
        status: 'refused',
        reason: 'library-write-refused',
      });
    }
  });

  it('refuses library-write-refused when the write throws', async () => {
    const deps = makeDeps();
    deps.pushSpy.mockRejectedValueOnce(new Error('write exploded'));
    expect(await mintAgentRunRestorePointV1(deps)).toEqual({
      status: 'refused',
      reason: 'library-write-refused',
    });
  });

  it('records the tile id of the CAPTURE as the durable pointer', async () => {
    // The head-swap surprise (spec §8.5): after the mint the pre-run bytes are
    // the ref's HEAD; a later Save Version archives them into `versions[]`.
    // The recorded pointer must therefore be the capture's `tileDocumentId`
    // (which resolves in either position), never the ref id or a slot index.
    // The real-store proof that the id survives the swap lives beside the
    // durable mutator's own tests, in `src/state/libraryStore.test.ts`.
    const deps = makeDeps();
    const result = await mintAgentRunRestorePointV1(deps);
    if (result.status !== 'minted') throw new Error('expected minted');
    expect(result.point.tileDocumentId).toBe('library-doc-fresh-capture');
  });
});

describe('mintAgentRunLibraryTargetRestorePointV1 (CR9 — the reservation is a precondition)', () => {
  const HEAD = 'library-doc-old-head';

  function targetProject(overrides: Partial<LibraryDocumentRef> = {}, updatedAt = 1): LibraryProject {
    return { ...makeProject(makeRef(overrides)), updatedAt };
  }

  function makeTargetDeps(
    overrides: Partial<MintAgentRunLibraryTargetRestorePointDepsV1> = {},
  ): MintAgentRunLibraryTargetRestorePointDepsV1 & { readonly reserveSpy: ReturnType<typeof vi.fn> } {
    const reserveSpy = vi.fn(async () => ({
      status: 'changed' as const,
      project: targetProject({
        versions: [{
          id: 'reserved-version', tileDocumentId: HEAD, savedAt: 9, estimatedBytes: 1, revisionAtSave: 0,
        }],
      }),
    }));
    const deps: MintAgentRunLibraryTargetRestorePointDepsV1 = {
      target: {
        projectId: PROJECT_ID,
        documentRefId: REF_ID,
        expectedHeadTileDocumentId: HEAD,
        expectedProjectUpdatedAt: 1,
      },
      document: createBlankDocument(2000, 1500, 'Sunset master'),
      versionId: 'reserved-version',
      readProjects: () => [targetProject()],
      assessCapacity: vi.fn(async () => ({ decision: 'save-requested' })) as unknown as
        MintAgentRunLibraryTargetRestorePointDepsV1['assessCapacity'],
      reserveVersion: reserveSpy as unknown as MintAgentRunLibraryTargetRestorePointDepsV1['reserveVersion'],
      now: () => 1_724_800_000_000,
      ...overrides,
    };
    return { ...deps, reserveSpy };
  }

  it('reserves against the live head and reports what came back', async () => {
    const deps = makeTargetDeps();

    const result = await mintAgentRunLibraryTargetRestorePointV1(deps);

    expect(result).toEqual({
      status: 'minted',
      preparation: {
        version: 1,
        state: 'prepared',
        projectId: PROJECT_ID,
        documentRefId: REF_ID,
        versionId: 'reserved-version',
        priorTileId: HEAD,
        versionCountAfter: 1,
        projectUpdatedAtAfter: 1,
        preparedAt: 1_724_800_000_000,
      },
    });
    expect(deps.reserveSpy).toHaveBeenCalledWith({
      projectId: PROJECT_ID,
      documentRefId: REF_ID,
      versionId: 'reserved-version',
      expectedHeadTileDocumentId: HEAD,
      expectedVersionCount: 0,
      expectedProjectUpdatedAt: 1,
    });
  });

  it('refuses a full ref before it reads capacity or writes anything', async () => {
    const assessCapacity = vi.fn(async () => ({ decision: 'save-requested' }));
    const deps = makeTargetDeps({
      readProjects: () => [targetProject({
        versions: Array.from({ length: MAX_DOCUMENT_VERSIONS }, (_unused, index) => makeVersion(index)),
      })],
      assessCapacity: assessCapacity as unknown as MintAgentRunLibraryTargetRestorePointDepsV1['assessCapacity'],
    });

    expect(await mintAgentRunLibraryTargetRestorePointV1(deps))
      .toEqual({ status: 'refused', reason: 'version-slots-full' });
    expect(assessCapacity).not.toHaveBeenCalled();
    expect(deps.reserveSpy).not.toHaveBeenCalled();
  });

  it('refuses a moved head or a moved project chain without writing', async () => {
    const moved = makeTargetDeps({
      readProjects: () => [targetProject({ source: { kind: 'snapshot', tileDocumentId: 'someone-elses-head' } })],
    });
    expect(await mintAgentRunLibraryTargetRestorePointV1(moved))
      .toEqual({ status: 'refused', reason: 'head-moved' });
    expect(moved.reserveSpy).not.toHaveBeenCalled();

    const drifted = makeTargetDeps({ readProjects: () => [targetProject({}, 77)] });
    expect(await mintAgentRunLibraryTargetRestorePointV1(drifted))
      .toEqual({ status: 'refused', reason: 'project-chain-moved' });
    expect(drifted.reserveSpy).not.toHaveBeenCalled();
  });

  it('refuses a non-snapshot ref, and never downgrades an editable capacity refusal', async () => {
    const placeholder = makeTargetDeps({
      readProjects: () => [targetProject({ source: { kind: 'placeholder', reason: 'remote-pending' } })],
    });
    expect(await mintAgentRunLibraryTargetRestorePointV1(placeholder))
      .toEqual({ status: 'refused', reason: 'ref-not-snapshot' });

    const flattened = makeTargetDeps({
      assessCapacity: vi.fn(async () => ({ decision: 'offer-flattened' })) as unknown as
        MintAgentRunLibraryTargetRestorePointDepsV1['assessCapacity'],
    });
    expect(await mintAgentRunLibraryTargetRestorePointV1(flattened))
      .toEqual({ status: 'refused', reason: 'snapshot-capacity-unavailable' });
    expect(flattened.reserveSpy).not.toHaveBeenCalled();
  });

  it('maps every transaction refusal to its own reason', async () => {
    for (const [reason, expected] of [
      ['version-slots-full', 'version-slots-full'],
      ['ref-not-snapshot', 'ref-not-snapshot'],
      ['head-moved', 'head-moved'],
      ['version-count-moved', 'version-count-moved'],
      ['project-chain-moved', 'project-chain-moved'],
      ['version-already-reserved', 'library-write-refused'],
    ] as const) {
      const deps = makeTargetDeps({
        reserveVersion: (async () => ({ status: 'refused', reason })) as unknown as
          MintAgentRunLibraryTargetRestorePointDepsV1['reserveVersion'],
      });
      expect(await mintAgentRunLibraryTargetRestorePointV1(deps))
        .toEqual({ status: 'refused', reason: expected });
    }
  });

  it('refuses a write-back that did not actually preserve the head', async () => {
    // The transaction claimed success but installed the reservation as the
    // head. Believing the request instead of the record would report a way
    // back that does not exist, and the mutation runs next.
    const deps = makeTargetDeps({
      reserveVersion: (async () => ({
        status: 'changed',
        project: {
          ...makeProject(makeRef({ source: { kind: 'snapshot', tileDocumentId: 'library-doc-replaced' } })),
          updatedAt: 1,
        },
      })) as unknown as MintAgentRunLibraryTargetRestorePointDepsV1['reserveVersion'],
    });

    expect(await mintAgentRunLibraryTargetRestorePointV1(deps))
      .toEqual({ status: 'refused', reason: 'library-write-refused' });
  });

  it('refuses when the reserved version points somewhere other than the pre-run head', async () => {
    const deps = makeTargetDeps({
      reserveVersion: (async () => ({
        status: 'changed',
        project: {
          ...makeProject(makeRef({
            versions: [{ id: 'reserved-version', tileDocumentId: 'library-doc-somewhere-else', savedAt: 9, estimatedBytes: 1, revisionAtSave: 0 }],
          })),
          updatedAt: 1,
        },
      })) as unknown as MintAgentRunLibraryTargetRestorePointDepsV1['reserveVersion'],
    });

    expect(await mintAgentRunLibraryTargetRestorePointV1(deps))
      .toEqual({ status: 'refused', reason: 'library-write-refused' });
  });
});
