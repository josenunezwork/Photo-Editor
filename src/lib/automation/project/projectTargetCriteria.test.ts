import { describe, expect, it } from 'vitest';

import type { LibraryDocumentRef } from '@/lib/library/types';
import { MAX_LIBRARY_THUMBNAIL_BYTES } from '@/lib/library/libraryDb';

import {
  canonicalProjectTargetCriteriaV1Json,
  createProjectTargetCriteriaV1,
  fingerprintProjectTargetCriteriaV1,
  parseProjectTargetCriteriaV1,
} from './projectTargetCriteria';
import { resolveProjectTargetCriteriaV1 } from './resolveProjectTargetCriteria';

function ref(
  id: string,
  overrides: Partial<LibraryDocumentRef> = {},
): LibraryDocumentRef {
  return {
    id,
    title: `${id}.png`,
    width: 1200,
    height: 800,
    layerCount: 2,
    thumbnail: 'data:image/png;base64,AA==',
    addedAt: 10,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
    ...overrides,
  };
}

const every = {
  match: 'all',
  predicates: [],
  order: 'project-order',
  take: null,
};

describe('Project Target Criteria V1', () => {
  it('normalizes a closed immutable AST without accepting treatment or target fields', () => {
    const criteria = createProjectTargetCriteriaV1({
      match: 'all',
      order: 'project-order',
      take: 2,
      predicates: [
        { field: 'title', operator: 'contains', value: 'Cafe\u0301' },
      ],
    });
    expect(criteria).toEqual({
      match: 'all',
      order: 'project-order',
      take: 2,
      predicates: [{ field: 'title', operator: 'contains', value: 'Café' }],
    });
    expect(Object.isFrozen(criteria)).toBe(true);
    expect(Object.isFrozen(criteria.predicates)).toBe(true);
    expect(Object.isFrozen(criteria.predicates[0])).toBe(true);
    expect(
      parseProjectTargetCriteriaV1({ ...every, ids: ['not-allowed'] }).criteria,
    ).toBeNull();
    expect(
      parseProjectTargetCriteriaV1({ ...every, script: 'run()' }).criteria,
    ).toBeNull();
    expect(
      parseProjectTargetCriteriaV1({ ...every, treatment: { action: 'blur' } })
        .criteria,
    ).toBeNull();
  });

  it('rejects accessors, proxies that throw, prototypes, symbols, sparse arrays, and polluted predicate data', () => {
    const accessor = { ...every };
    Object.defineProperty(accessor, 'take', {
      enumerable: true,
      get: () => null,
    });
    expect(parseProjectTargetCriteriaV1(accessor).criteria).toBeNull();
    const proxy = new Proxy(every, {
      getOwnPropertyDescriptor: () => {
        throw new Error('trap');
      },
    });
    expect(parseProjectTargetCriteriaV1(proxy).criteria).toBeNull();
    expect(
      parseProjectTargetCriteriaV1(
        Object.assign(Object.create({ match: 'all' }), every),
      ).criteria,
    ).toBeNull();
    const symbol = { ...every, [Symbol('hidden')]: true };
    expect(parseProjectTargetCriteriaV1(symbol).criteria).toBeNull();
    const sparse = { ...every, predicates: new Array(1) };
    expect(parseProjectTargetCriteriaV1(sparse).criteria).toBeNull();
    const extraArrayProperty: unknown[] = [];
    Object.defineProperty(extraArrayProperty, 'providerOutput', {
      enumerable: false,
      value: 'not-data',
    });
    expect(
      parseProjectTargetCriteriaV1({ ...every, predicates: extraArrayProperty })
        .criteria,
    ).toBeNull();
    const lengthSpoof = new Proxy([], {
      getOwnPropertyDescriptor: (_target, key) =>
        key === 'length'
          ? {
              configurable: false,
              enumerable: false,
              writable: true,
              value: 12,
            }
          : undefined,
    });
    expect(
      parseProjectTargetCriteriaV1({ ...every, predicates: lengthSpoof })
        .criteria,
    ).toBeNull();
    expect(
      parseProjectTargetCriteriaV1({
        ...every,
        predicates: [
          {
            field: 'title',
            operator: 'contains',
            value: 'sun',
            __proto__: { execution: true },
          },
        ],
      }).criteria,
    ).toBeNull();
  });

  it('treats title tests as bounded normalized literals, never paths, regex, controls, or bidi text', () => {
    const valid = {
      ...every,
      predicates: [
        { field: 'title', operator: 'contains', value: 'München (v2).*' },
      ],
    };
    expect(createProjectTargetCriteriaV1(valid).predicates[0]).toMatchObject({
      value: 'München (v2).*',
    });
    for (const value of [
      'folder/photo.png',
      'C:\\photos\\a.png',
      '../private',
      'file:///secret',
      'bad\u0000name',
      'bad\u202ename',
    ]) {
      expect(
        parseProjectTargetCriteriaV1({
          ...every,
          predicates: [{ field: 'title', operator: 'contains', value }],
        }).criteria,
      ).toBeNull();
    }
    expect(
      parseProjectTargetCriteriaV1({
        ...every,
        predicates: [{ field: 'title', operator: 'contains', value: '' }],
      }).criteria,
    ).toBeNull();
    expect(
      parseProjectTargetCriteriaV1({
        ...every,
        predicates: [{ field: 'title', operator: 'regex', value: '.*' }],
      }).criteria,
    ).toBeNull();
    expect(
      parseProjectTargetCriteriaV1({
        ...every,
        predicates: [
          { field: 'title', operator: 'contains', value: 'x'.repeat(129) },
        ],
      }).criteria,
    ).toBeNull();
  });

  it('rejects non-finite and out-of-range values in every bounded numeric family', () => {
    const invalid = [
      { field: 'rating', operator: 'gte', value: 5.5 },
      { field: 'rating', operator: 'eq', value: Number.NaN },
      { field: 'rating', operator: 'eq', value: 0 },
      { field: 'width', operator: 'gte', value: 16_385 },
      { field: 'height', operator: 'lte', value: -1 },
      { field: 'layer-count', operator: 'eq', value: 1025 },
      { field: 'megapixels', operator: 'gte', value: Infinity },
      { field: 'megapixels', operator: 'gte', value: 0 },
      { field: 'aspect-ratio', operator: 'lte', value: 0 },
      { field: 'aspect-ratio', operator: 'lte', value: -0.1 },
    ];
    for (const predicate of invalid)
      expect(
        parseProjectTargetCriteriaV1({ ...every, predicates: [predicate] })
          .criteria,
      ).toBeNull();
    expect(
      parseProjectTargetCriteriaV1({ ...every, take: 0 }).criteria,
    ).toBeNull();
    expect(
      parseProjectTargetCriteriaV1({ ...every, take: 1001 }).criteria,
    ).toBeNull();
  });

  it('evaluates every predicate family using safe defaults for missing cull metadata', () => {
    const docs = [
      ref('wide-pick', {
        rating: 5,
        flag: 'pick',
        width: 1600,
        height: 800,
        layerCount: 3,
        source: { kind: 'handle', handle: {} as FileSystemFileHandle },
      }),
      ref('square-unset', {
        title: 'Café final.png',
        width: 800,
        height: 800,
        layerCount: 1,
        rating: undefined,
        flag: undefined,
      }),
      ref('tall-reject', {
        title: 'portrait-final.png',
        width: 600,
        height: 1200,
        layerCount: 5,
        rating: 2,
        flag: 'reject',
      }),
    ];
    const select = (predicate: object) =>
      resolveProjectTargetCriteriaV1(
        { ...every, predicates: [predicate] },
        docs,
      ).selectedIds;
    expect(select({ field: 'rating', operator: 'gte', value: 5 })).toEqual([
      'wide-pick',
    ]);
    expect(select({ field: 'rating', operator: 'unset' })).toEqual([
      'square-unset',
    ]);
    expect(
      select({ field: 'flag', operator: 'eq', value: 'unflagged' }),
    ).toEqual(['square-unset']);
    expect(
      select({ field: 'title', operator: 'equals', value: 'CAFÉ FINAL.PNG' }),
    ).toEqual(['square-unset']);
    expect(
      select({ field: 'title', operator: 'starts-with', value: 'café' }),
    ).toEqual(['square-unset']);
    expect(
      select({ field: 'title', operator: 'ends-with', value: '.png' }),
    ).toEqual(['wide-pick', 'square-unset', 'tall-reject']);
    expect(select({ field: 'width', operator: 'gte', value: 1000 })).toEqual([
      'wide-pick',
    ]);
    expect(select({ field: 'height', operator: 'lte', value: 800 })).toEqual([
      'wide-pick',
      'square-unset',
    ]);
    expect(select({ field: 'layer-count', operator: 'eq', value: 5 })).toEqual([
      'tall-reject',
    ]);
    expect(
      select({ field: 'orientation', operator: 'eq', value: 'square' }),
    ).toEqual(['square-unset']);
    expect(
      select({ field: 'source-kind', operator: 'eq', value: 'handle' }),
    ).toEqual(['wide-pick']);
    expect(
      select({ field: 'megapixels', operator: 'gte', value: 1.2 }),
    ).toEqual(['wide-pick']);
    expect(
      select({ field: 'aspect-ratio', operator: 'lte', value: 0.5 }),
    ).toEqual(['tall-reject']);
  });

  it('applies match, stable sort, and take only after all local predicates and excludes placeholders', () => {
    const docs = [
      ref('one', { rating: 3, addedAt: 10 }),
      ref('two', { rating: 5, addedAt: 10 }),
      ref('three', { rating: 5, addedAt: 9 }),
      ref('remote', {
        source: { kind: 'placeholder', reason: 'remote-pending' },
        thumbnail: null,
      }),
    ];
    const all = resolveProjectTargetCriteriaV1(
      {
        match: 'all',
        order: 'rating-desc',
        take: 2,
        predicates: [{ field: 'rating', operator: 'gte', value: 3 }],
      },
      docs,
    );
    expect(all.selectedIds).toEqual(['two', 'three']);
    expect(all.counts).toEqual({
      candidate: 4,
      eligible: 3,
      matched: 3,
      selected: 2,
      overflow: 1,
      unavailable: 1,
      missingThumbnail: 1,
    });
    const any = resolveProjectTargetCriteriaV1(
      {
        match: 'any',
        order: 'project-order',
        take: null,
        predicates: [
          { field: 'rating', operator: 'eq', value: 3 },
          { field: 'title', operator: 'contains', value: 'three' },
        ],
      },
      docs,
    );
    expect(any.selectedIds).toEqual(['one', 'three']);
    expect(Object.isFrozen(any.selectedIds)).toBe(true);
    expect(Object.isFrozen(any.counts)).toBe(true);
  });

  it('counts only bounded local raster data URLs as available previews without fetching them', () => {
    const docs = [
      ref('png', { thumbnail: 'data:image/png;base64,AA==' }),
      ref('jpeg', { thumbnail: 'data:image/jpeg;base64,AA==' }),
      ref('webp', { thumbnail: 'data:image/webp;base64,AA==' }),
      ref('https', { thumbnail: 'https://example.test/thumbnail.png' }),
      ref('blob', { thumbnail: 'blob:https://example.test/thumbnail' }),
      ref('file', { thumbnail: 'file:///private/thumbnail.png' }),
      ref('svg', { thumbnail: 'data:image/svg+xml;base64,AA==' }),
      ref('text', { thumbnail: 'data:text/plain;base64,AA==' }),
      ref('malformed', { thumbnail: 'data:image/png;base64,***' }),
      ref('oversized', {
        thumbnail: `data:image/png;base64,${'A'.repeat(MAX_LIBRARY_THUMBNAIL_BYTES)}`,
      }),
    ];

    const result = resolveProjectTargetCriteriaV1(every, docs);
    expect(result.counts).toEqual({
      candidate: 10,
      eligible: 10,
      matched: 10,
      selected: 10,
      overflow: 0,
      unavailable: 0,
      missingThumbnail: 7,
    });
  });

  it('reports unavailable placeholders once as unavailable and once as lacking a preview', () => {
    const result = resolveProjectTargetCriteriaV1(every, [
      ref('available'),
      ref('placeholder', {
        source: { kind: 'placeholder', reason: 'remote-pending' },
        thumbnail: 'data:image/png;base64,AA==',
      }),
    ]);

    expect(result.counts).toEqual({
      candidate: 2,
      eligible: 1,
      matched: 1,
      selected: 1,
      overflow: 0,
      unavailable: 1,
      missingThumbnail: 1,
    });
  });

  it('detaches criteria and candidate reads before returning stable correlation material', () => {
    const input = {
      match: 'all',
      order: 'project-order',
      take: null,
      predicates: [{ field: 'title', operator: 'contains', value: 'before' }],
    };
    const docs = [ref('before')];
    const result = resolveProjectTargetCriteriaV1(input, docs);
    input.predicates[0].value = 'after';
    docs[0].id = 'changed';
    docs[0].title = 'after.png';
    expect(result.criteria.predicates[0]).toMatchObject({ value: 'before' });
    expect(result.selectedIds).toEqual(['before']);
    expect(result.criteriaJson).toBe(
      canonicalProjectTargetCriteriaV1Json(result.criteria),
    );
    expect(result.criteriaFingerprint).toBe(
      fingerprintProjectTargetCriteriaV1(result.criteria),
    );
    expect(result.criteriaFingerprint).toMatch(
      /^project-target-criteria-v1:[a-f0-9]{16}$/,
    );
  });

  it('uses locale-independent title matching and Unicode code-point title ordering', () => {
    const docs = [
      ref('z', { title: 'Zulu.png' }),
      ref('a', { title: 'alpha.png' }),
      ref('accent', { title: 'Ångström.png' }),
    ];
    const order = resolveProjectTargetCriteriaV1(
      { ...every, order: 'title-asc' },
      docs,
    );
    expect(order.selectedIds).toEqual(['a', 'z', 'accent']);
    expect(
      resolveProjectTargetCriteriaV1(
        {
          ...every,
          predicates: [
            { field: 'title', operator: 'contains', value: 'ÅNGSTRÖM' },
          ],
        },
        docs,
      ).selectedIds,
    ).toEqual(['accent']);
  });

  it('allows large projects when local rules resolve to at most the target cap', () => {
    const docs = Array.from({ length: 1001 }, (_, index) =>
      ref(`image-${index}`, { rating: index === 1000 ? 5 : 1 }),
    );
    const result = resolveProjectTargetCriteriaV1(
      { ...every, predicates: [{ field: 'rating', operator: 'eq', value: 5 }] },
      docs,
    );
    expect(result.selectedIds).toEqual(['image-1000']);
    expect(result.counts).toMatchObject({
      candidate: 1001,
      eligible: 1001,
      matched: 1,
      selected: 1,
      overflow: 0,
    });
  });

  it('fails with an actionable match cap when unbounded local criteria select too many project images', () => {
    const docs = Array.from({ length: 1001 }, (_, index) =>
      ref(`image-${index}`),
    );
    expect(() => resolveProjectTargetCriteriaV1(every, docs)).toThrow(
      /matched 1,001 images.*1000-target Batch Treatment cap.*Maximum matches to 1000 or fewer/i,
    );
  });

  it('allows a bounded take to cap large results deterministically after sorting', () => {
    const docs = Array.from({ length: 1002 }, (_, index) =>
      ref(`image-${index}`, {
        title: `image-${String(1002 - index).padStart(4, '0')}.png`,
        rating: index % 2 === 0 ? 5 : 4,
        addedAt: index % 3,
      }),
    );
    const criteria = { ...every, order: 'title-asc', take: 1000 };
    const first = resolveProjectTargetCriteriaV1(criteria, docs);
    const second = resolveProjectTargetCriteriaV1(criteria, docs);
    expect(first.selectedIds).toEqual(second.selectedIds);
    expect(first.selectedIds).toHaveLength(1000);
    expect(first.selectedIds.slice(0, 3)).toEqual([
      'image-1001',
      'image-1000',
      'image-999',
    ]);
    expect(first.counts).toMatchObject({
      candidate: 1002,
      matched: 1002,
      selected: 1000,
      overflow: 2,
    });
  });

  it('fails closed for malformed candidate records and hostile large collections without reading prototype fields', () => {
    const getter = ref('safe');
    Object.defineProperty(getter, 'id', {
      enumerable: true,
      get: () => 'unsafe',
    });
    const inherited = Object.assign(
      Object.create({ id: 'inherited' }),
      ref('safe'),
    ) as LibraryDocumentRef;
    delete (inherited as Partial<LibraryDocumentRef>).id;
    const output = resolveProjectTargetCriteriaV1(every, [getter, inherited]);
    expect(output.counts).toMatchObject({
      candidate: 2,
      eligible: 0,
      unavailable: 2,
      selected: 0,
    });
    const hostile = Array.from({ length: 1001 }, (_, index) =>
      ref(String(index)),
    );
    Object.defineProperty(hostile, 'unexpected', {
      enumerable: false,
      value: 'not-project-data',
    });
    expect(() =>
      resolveProjectTargetCriteriaV1({ ...every, take: 1000 }, hostile),
    ).toThrow(/dense local data array/i);
  });

  it('rejects duplicate local document references before rendering an ambiguous scope', () => {
    expect(() =>
      resolveProjectTargetCriteriaV1(every, [
        ref('duplicate'),
        ref('duplicate', { title: 'same-reference-again.png' }),
      ]),
    ).toThrow(/duplicate document reference IDs/i);
  });
});
