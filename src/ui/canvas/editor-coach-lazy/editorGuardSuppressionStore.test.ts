import { describe, expect, it } from 'vitest';

import {
  EDITOR_GUARD_SUPPRESSION_DURATION_MS,
  EDITOR_GUARD_SUPPRESSION_STORAGE_KEY,
  clearEditorGuardSuppressionsV1,
  createEditorGuardSuppressionDocumentV1,
  editorGuardCodeIsSuppressedV1,
  loadEditorGuardSuppressionsV1,
  parseEditorGuardSuppressionDocumentTextV1,
  saveEditorGuardSuppressionsV1,
  serializeEditorGuardSuppressionDocumentV1,
  withEditorGuardSuppressionV1,
} from './editorGuardSuppressionStore';

const NOW = 1_800_000_000_000;

function memoryStorage(seed?: string): Storage & { readonly writes: string[] } {
  const map = new Map<string, string>();
  if (seed !== undefined) map.set(EDITOR_GUARD_SUPPRESSION_STORAGE_KEY, seed);
  const writes: string[] = [];
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => { writes.push('remove:' + key); map.delete(key); },
    setItem: (key: string, value: string) => { writes.push('set:' + key); map.set(key, value); },
    writes,
  } as Storage & { readonly writes: string[] };
}

describe('editor Guard suppression storage', () => {
  it('uses a gimpshop: key so Erase Local Data covers it with no edit elsewhere', () => {
    expect(EDITOR_GUARD_SUPPRESSION_STORAGE_KEY.startsWith('gimpshop:')).toBe(true);
  });

  it('suppresses for exactly seven days', () => {
    expect(EDITOR_GUARD_SUPPRESSION_DURATION_MS).toBe(7 * 24 * 60 * 60 * 1000);
    const document = withEditorGuardSuppressionV1(
      createEditorGuardSuppressionDocumentV1(), 'highlight-clipping-introduced', NOW,
    );
    expect(document.rows[0]?.suppressedUntil).toBe(NOW + EDITOR_GUARD_SUPPRESSION_DURATION_MS);
  });

  it('suppresses only the implicated code, and expires on its own', () => {
    const document = withEditorGuardSuppressionV1(
      createEditorGuardSuppressionDocumentV1(), 'white-balance-drifted', NOW,
    );
    expect(editorGuardCodeIsSuppressedV1(document, 'white-balance-drifted', NOW)).toBe(true);
    expect(editorGuardCodeIsSuppressedV1(document, 'zone-contrast-collapsed', NOW)).toBe(false);
    expect(editorGuardCodeIsSuppressedV1(
      document, 'white-balance-drifted', NOW + EDITOR_GUARD_SUPPRESSION_DURATION_MS,
    )).toBe(false);
  });

  it('is tightening-only: a repeat press never shortens a live suppression', () => {
    const first = withEditorGuardSuppressionV1(createEditorGuardSuppressionDocumentV1(), 'shadow-clipping-introduced', NOW);
    const earlier = withEditorGuardSuppressionV1(first, 'shadow-clipping-introduced', NOW - 60_000);
    expect(earlier.rows).toHaveLength(1);
    expect(earlier.rows[0]?.suppressedUntil).toBe(first.rows[0]?.suppressedUntil);
  });

  it('keeps at most one row per code, in canonical order', () => {
    let document = createEditorGuardSuppressionDocumentV1();
    for (const code of ['zone-contrast-collapsed', 'highlight-clipping-introduced', 'zone-contrast-collapsed'] as const) {
      document = withEditorGuardSuppressionV1(document, code, NOW);
    }
    expect(document.rows.map((row) => row.code)).toEqual([
      'highlight-clipping-introduced', 'zone-contrast-collapsed',
    ]);
    expect(document.rows).toHaveLength(2);
  });

  it('serializes no grant-shaped field, and no identity at all', () => {
    let document = createEditorGuardSuppressionDocumentV1();
    for (const code of ['highlight-clipping-introduced', 'white-balance-drifted'] as const) {
      document = withEditorGuardSuppressionV1(document, code, NOW);
    }
    const serialized = serializeEditorGuardSuppressionDocumentV1(document);
    expect(serialized).toBe(JSON.stringify({
      rows: [
        { code: 'highlight-clipping-introduced', suppressedUntil: NOW + EDITOR_GUARD_SUPPRESSION_DURATION_MS },
        { code: 'white-balance-drifted', suppressedUntil: NOW + EDITOR_GUARD_SUPPRESSION_DURATION_MS },
      ],
      version: 1,
    }));
    expect(serialized).not.toMatch(
      /grant|allow|approve|accept|commit|arm|token|authority|runId|documentId|params|preset|scale|frame|report|magnitude/i,
    );
  });

  it('rejects an unknown key, a duplicate code, a wrong version, and a bad order', () => {
    const until = NOW + EDITOR_GUARD_SUPPRESSION_DURATION_MS;
    const rejected = [
      JSON.stringify({ extra: 1, rows: [], version: 1 }),
      JSON.stringify({ rows: [{ code: 'white-balance-drifted', grant: true, suppressedUntil: until }], version: 1 }),
      JSON.stringify({ rows: [
        { code: 'white-balance-drifted', suppressedUntil: until },
        { code: 'white-balance-drifted', suppressedUntil: until },
      ], version: 1 }),
      JSON.stringify({ rows: [
        { code: 'white-balance-drifted', suppressedUntil: until },
        { code: 'highlight-clipping-introduced', suppressedUntil: until },
      ], version: 1 }),
      JSON.stringify({ rows: [], version: 2 }),
      JSON.stringify({ rows: [{ code: 'perceptual-change-large', suppressedUntil: until }], version: 1 }),
      JSON.stringify({ rows: [{ code: 'white-balance-drifted', suppressedUntil: -1 }], version: 1 }),
      JSON.stringify({ rows: [{ code: 'white-balance-drifted', suppressedUntil: 1.5 }], version: 1 }),
      'not json',
      '[]',
    ];
    for (const raw of rejected) {
      expect(parseEditorGuardSuppressionDocumentTextV1(raw).ok, raw).toBe(false);
    }
  });

  it('round-trips a valid document', () => {
    const document = withEditorGuardSuppressionV1(createEditorGuardSuppressionDocumentV1(), 'zone-contrast-collapsed', NOW);
    const parsed = parseEditorGuardSuppressionDocumentTextV1(serializeEditorGuardSuppressionDocumentV1(document));
    expect(parsed.ok && parsed.document).toEqual(document);
  });

  it('a malformed stored value is unreadable and is never repaired by the read', () => {
    const storage = memoryStorage('{"rows":[{"code":"nope","suppressedUntil":1}],"version":1}');
    const resolution = loadEditorGuardSuppressionsV1(storage);
    expect(resolution.status).toBe('unreadable');
    expect(storage.writes).toEqual([]);
    expect(storage.getItem(EDITOR_GUARD_SUPPRESSION_STORAGE_KEY))
      .toBe('{"rows":[{"code":"nope","suppressedUntil":1}],"version":1}');
  });

  it('an absent key is the ordinary empty baseline, not a degraded state', () => {
    const resolution = loadEditorGuardSuppressionsV1(memoryStorage());
    expect(resolution).toMatchObject({ origin: 'empty-baseline', status: 'ready' });
  });

  it('unavailable storage is unreadable in both directions', () => {
    expect(loadEditorGuardSuppressionsV1(null)).toMatchObject({ code: 'guard-storage-unavailable', status: 'unreadable' });
    expect(saveEditorGuardSuppressionsV1(createEditorGuardSuppressionDocumentV1(), null))
      .toMatchObject({ code: 'guard-storage-unavailable', ok: false });
    expect(clearEditorGuardSuppressionsV1(null)).toMatchObject({ code: 'guard-storage-unavailable', ok: false });
  });

  it('a failed write leaves the previously stored value standing', () => {
    const previous = serializeEditorGuardSuppressionDocumentV1(
      withEditorGuardSuppressionV1(createEditorGuardSuppressionDocumentV1(), 'white-balance-drifted', NOW),
    );
    const storage = memoryStorage(previous);
    const failing = { ...storage, setItem: () => { throw new Error('quota'); } } as unknown as Storage;
    const result = saveEditorGuardSuppressionsV1(
      withEditorGuardSuppressionV1(createEditorGuardSuppressionDocumentV1(), 'zone-contrast-collapsed', NOW),
      failing,
    );
    expect(result).toMatchObject({ code: 'guard-storage-write-failed', ok: false });
    expect(storage.getItem(EDITOR_GUARD_SUPPRESSION_STORAGE_KEY)).toBe(previous);
  });

  it('clear removes the key rather than writing an empty document', () => {
    const storage = memoryStorage(serializeEditorGuardSuppressionDocumentV1(
      withEditorGuardSuppressionV1(createEditorGuardSuppressionDocumentV1(), 'white-balance-drifted', NOW),
    ));
    expect(clearEditorGuardSuppressionsV1(storage)).toMatchObject({ ok: true });
    expect(storage.getItem(EDITOR_GUARD_SUPPRESSION_STORAGE_KEY)).toBeNull();
    expect(storage.writes[storage.writes.length - 1]).toBe('remove:' + EDITOR_GUARD_SUPPRESSION_STORAGE_KEY);
  });
});
