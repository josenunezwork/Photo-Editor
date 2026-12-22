import { describe, expect, it } from 'vitest';

import { libraryThumbnailReference } from '@/lib/library/documentThumbnailStore';
import type { LibraryDocumentRef } from '@/lib/library/types';

import {
  canonicalProjectMissionScopeV1Json,
  createProjectMissionScopeV1,
  parseProjectMissionScopeV1,
  validateProjectMissionScopeV1,
} from './projectMissionScope';

function ref(
  id: string,
  overrides: Partial<LibraryDocumentRef> = {},
): LibraryDocumentRef {
  return {
    id: refId(id),
    title: `${id}.png`,
    width: 1200,
    height: 800,
    layerCount: 1,
    thumbnail: 'data:image/png;base64,AA==',
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
    addedAt: 1,
    ...overrides,
  };
}

// Mirrors the non-UUID fallback grammar used by createId('library-doc-ref').
function refId(label: string): string {
  return `library-doc-ref-${label}-test`;
}

const criteria = {
  match: 'all',
  predicates: [{ field: 'flag', operator: 'eq', value: 'pick' }],
  order: 'rating-desc',
  take: 2,
};

describe('Project Mission Scope V1', () => {
  it('constructs frozen, detached local provenance in project order, never the matcher display order', () => {
    const documents = [
      ref('first', { flag: 'pick', rating: 1 }),
      ref('second', { flag: 'pick', rating: 5 }),
      ref('third', { flag: 'pick', rating: 3 }),
    ];
    const scope = createProjectMissionScopeV1(
      criteria,
      refId('second'),
      documents,
    );
    expect(scope.documentRefIds).toEqual([refId('second'), refId('third')]);
    expect(scope.selectedTargetCount).toBe(2);
    expect(scope.representativeDocumentRefId).toBe(refId('second'));
    expect(Object.isFrozen(scope)).toBe(true);
    expect(Object.isFrozen(scope.criteria)).toBe(true);
    expect(Object.isFrozen(scope.documentRefIds)).toBe(true);
    documents[1].rating = 1;
    expect(scope.documentRefIds).toEqual([refId('second'), refId('third')]);
  });

  it('canonicalizes only the closed local selection record, without a goal, project identity, provider material, or preview bytes', () => {
    const scope = createProjectMissionScopeV1(criteria, refId('second'), [
      ref('first', { flag: 'pick', rating: 1 }),
      ref('second', { flag: 'pick', rating: 5 }),
    ]);
    const json = canonicalProjectMissionScopeV1Json(scope);
    expect(json).toContain('project-mission-scope');
    expect(json).not.toMatch(/goal|projectId|provider|thumbnail|data:image/i);
    expect(canonicalProjectMissionScopeV1Json(JSON.parse(json))).toBe(json);
  });

  it('fails closed when forged criteria, fingerprint, count, representative, order, or manual selection differs from the current project', () => {
    const documents = [
      ref('first', { flag: 'pick', rating: 1 }),
      ref('second', { flag: 'pick', rating: 5 }),
      ref('third', { flag: 'pick', rating: 3 }),
    ];
    const scope = createProjectMissionScopeV1(
      criteria,
      refId('second'),
      documents,
    );
    const forged = (patch: object) => ({ ...scope, ...patch });
    expect(
      parseProjectMissionScopeV1(
        forged({
          criteriaFingerprint: 'project-target-criteria-v1:0000000000000000',
        }),
      ).scope,
    ).toBeNull();
    expect(
      parseProjectMissionScopeV1(forged({ selectedTargetCount: 1 })).scope,
    ).toBeNull();
    expect(
      parseProjectMissionScopeV1(
        forged({ representativeDocumentRefId: refId('first') }),
      ).scope,
    ).toBeNull();
    expect(() =>
      validateProjectMissionScopeV1(
        forged({ documentRefIds: [refId('third'), refId('second')] }),
        documents,
      ),
    ).toThrow(/no longer matches/);
    expect(() =>
      validateProjectMissionScopeV1(
        forged({ documentRefIds: [refId('first'), refId('second')] }),
        documents,
      ),
    ).toThrow(/no longer matches/);
    expect(() =>
      validateProjectMissionScopeV1(
        forged({ criteria: { ...criteria, take: 1 } }),
        documents,
      ),
    ).toThrow();
  });

  it('accepts a representative whose thumbnail a project read names by reference', () => {
    const documents = [ref('first', { flag: 'pick', thumbnail: libraryThumbnailReference('project', refId('first'), 'rev-1') })];
    expect(() => createProjectMissionScopeV1({ ...criteria, order: 'project-order', take: null }, refId('first'), documents)).not.toThrow();
  });

  it('requires a current selected representative with a bounded local preview', () => {
    const documents = [
      ref('first', { flag: 'pick' }),
      ref('second', {
        flag: 'pick',
        thumbnail: 'https://example.test/private.png',
      }),
    ];
    expect(() =>
      createProjectMissionScopeV1(
        { ...criteria, order: 'project-order', take: null },
        refId('second'),
        documents,
      ),
    ).toThrow(/bounded local preview/);
    const scope = createProjectMissionScopeV1(
      { ...criteria, order: 'project-order', take: null },
      refId('first'),
      documents,
    );
    expect(() =>
      validateProjectMissionScopeV1(scope, [
        ...documents.slice(0, 1),
        ref('second', { flag: 'pick', thumbnail: null }),
      ]),
    ).not.toThrow();
  });

  it('inspects a dense large project while freezing only the locally narrowed selection in project order', () => {
    const documents = Array.from({ length: 1400 }, (_, index) =>
      ref(String(index), {
        flag: index >= 1200 && index < 1280 ? 'pick' : undefined,
        rating: index,
      }),
    );
    const narrowed = {
      match: 'all',
      predicates: [{ field: 'flag', operator: 'eq', value: 'pick' }],
      order: 'rating-desc',
      take: 80,
    } as const;
    const scope = createProjectMissionScopeV1(
      narrowed,
      refId('1200'),
      documents,
    );

    expect(scope.selectedTargetCount).toBe(80);
    expect(scope.documentRefIds).toEqual(
      Array.from({ length: 80 }, (_, index) => refId(String(1200 + index))),
    );
    expect(validateProjectMissionScopeV1(scope, documents)).toStrictEqual(
      scope,
    );
  });

  it('rejects more than 1,000 frozen IDs and an unbounded large-project match', () => {
    const documents = Array.from({ length: 1400 }, (_, index) =>
      ref(String(index), { flag: 'pick' }),
    );
    expect(() =>
      createProjectMissionScopeV1(
        { match: 'all', predicates: [], order: 'project-order', take: null },
        refId('0'),
        documents,
      ),
    ).toThrow(/matched 1,400 images.*1000-target Batch Treatment cap/i);

    const bounded = createProjectMissionScopeV1(
      {
        match: 'all',
        predicates: [{ field: 'flag', operator: 'eq', value: 'pick' }],
        order: 'project-order',
        take: 1000,
      },
      refId('0'),
      documents,
    );
    const oversized = {
      ...bounded,
      selectedTargetCount: 1001,
      documentRefIds: Array.from({ length: 1001 }, (_, index) =>
        refId(String(index)),
      ),
    };
    expect(parseProjectMissionScopeV1(oversized).scope).toBeNull();
  });

  it('revalidates a narrowed selection against drift in a large project', () => {
    const documents = Array.from({ length: 1400 }, (_, index) =>
      ref(String(index), {
        flag: index >= 1200 && index < 1280 ? 'pick' : undefined,
      }),
    );
    const narrowed = {
      match: 'all',
      predicates: [{ field: 'flag', operator: 'eq', value: 'pick' }],
      order: 'project-order',
      take: 80,
    } as const;
    const scope = createProjectMissionScopeV1(
      narrowed,
      refId('1200'),
      documents,
    );
    const drifted = documents.map((document, index) =>
      index === 1200 ? { ...document, flag: undefined } : document,
    );

    expect(() => validateProjectMissionScopeV1(scope, drifted)).toThrow(
      /no longer matches the current project selection/i,
    );
  });

  it('rejects prototypes, accessors, symbols, sparse lists, duplicate ids, and size limits without reading unsafe data', () => {
    const scope = createProjectMissionScopeV1(criteria, refId('second'), [
      ref('first', { flag: 'pick', rating: 1 }),
      ref('second', { flag: 'pick', rating: 5 }),
    ]);
    const accessor = { ...scope };
    Object.defineProperty(accessor, 'documentRefIds', {
      enumerable: true,
      get: () => ['second'],
    });
    expect(parseProjectMissionScopeV1(accessor).scope).toBeNull();
    expect(
      parseProjectMissionScopeV1({ ...scope, [Symbol('provider')]: true })
        .scope,
    ).toBeNull();
    expect(
      parseProjectMissionScopeV1(
        Object.assign(Object.create({ kind: 'project-mission-scope' }), scope),
      ).scope,
    ).toBeNull();
    expect(
      parseProjectMissionScopeV1({ ...scope, documentRefIds: new Array(2) })
        .scope,
    ).toBeNull();
    expect(
      parseProjectMissionScopeV1({
        ...scope,
        documentRefIds: [refId('second'), refId('second')],
      }).scope,
    ).toBeNull();
    expect(() =>
      validateProjectMissionScopeV1(scope, [ref('first'), ref('first')]),
    ).toThrow(/duplicate/);
    expect(() =>
      createProjectMissionScopeV1(
        { match: 'all', predicates: [], order: 'project-order', take: null },
        refId('0'),
        Array.from({ length: 1001 }, (_, index) => ref(String(index))),
      ),
    ).toThrow(/1000/);
    const hostileLarge = Array.from({ length: 1400 }, (_, index) =>
      ref(String(index), { flag: index < 80 ? 'pick' : undefined }),
    );
    delete hostileLarge[501];
    expect(() =>
      createProjectMissionScopeV1(
        {
          match: 'all',
          predicates: [{ field: 'flag', operator: 'eq', value: 'pick' }],
          order: 'project-order',
          take: 80,
        },
        refId('0'),
        hostileLarge,
      ),
    ).toThrow(/dense local data array/i);
  });

  it('rejects non-enumerable own fields in the scope, criteria, predicates, and ID list', () => {
    const scope = createProjectMissionScopeV1(criteria, refId('second'), [
      ref('first', { flag: 'pick', rating: 1 }),
      ref('second', { flag: 'pick', rating: 5 }),
    ]);
    const hiddenScope = { ...scope };
    Object.defineProperty(hiddenScope, 'hidden', { value: true });
    expect(parseProjectMissionScopeV1(hiddenScope).scope).toBeNull();

    const hiddenCriteria = { ...scope.criteria };
    Object.defineProperty(hiddenCriteria, 'hidden', { value: true });
    expect(
      parseProjectMissionScopeV1({ ...scope, criteria: hiddenCriteria }).scope,
    ).toBeNull();

    const hiddenPredicate = { ...scope.criteria.predicates[0] };
    Object.defineProperty(hiddenPredicate, 'hidden', { value: true });
    expect(
      parseProjectMissionScopeV1({
        ...scope,
        criteria: { ...scope.criteria, predicates: [hiddenPredicate] },
      }).scope,
    ).toBeNull();

    const hiddenIds = [...scope.documentRefIds];
    Object.defineProperty(hiddenIds, '0', {
      value: hiddenIds[0],
      enumerable: false,
    });
    expect(
      parseProjectMissionScopeV1({ ...scope, documentRefIds: hiddenIds }).scope,
    ).toBeNull();
  });

  it('accepts only opaque local library document-reference IDs', () => {
    const scope = createProjectMissionScopeV1(criteria, refId('second'), [
      ref('first', { flag: 'pick', rating: 1 }),
      ref('second', { flag: 'pick', rating: 5 }),
    ]);
    expect(
      parseProjectMissionScopeV1({
        ...scope,
        documentRefIds: ['second', refId('first')],
        representativeDocumentRefId: refId('first'),
      }).scope,
    ).toBeNull();
    expect(
      parseProjectMissionScopeV1({
        ...scope,
        documentRefIds: [
          'library-doc-ref-550e8400-e29b-41d4-a716-446655440000',
          refId('first'),
        ],
        representativeDocumentRefId: refId('first'),
      }).scope,
    ).not.toBeNull();
  });
});
