import { describe, expect, it, vi } from 'vitest';

import { MAX_DOCUMENT_VERSIONS } from '@/lib/library/libraryDb';
import type {
  LibraryDocumentRef,
  LibraryDocumentVersion,
  LibraryProject,
} from '@/lib/library/types';
import { createBlankDocument } from '@/model/Document';

import { mintAgentRunLibraryTargetRestorePointV1, type MintAgentRunLibraryTargetRestorePointDepsV1 } from './agentRunRestorePointMint';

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
