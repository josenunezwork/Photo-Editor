import { describe, expect, it } from 'vitest';

import {
  MAX_PINNED_COLOR_SAMPLERS,
  PINNED_COLOR_SAMPLERS_STORAGE_KEY,
  appendPinnedColorSampler,
  createPinnedColorSampler,
  loadPinnedColorSamplers,
  persistPinnedColorSamplers,
  refreshPinnedColorSampler,
  removePinnedColorSampler,
  renamePinnedColorSampler,
  type ColorSamplerDocumentContext,
} from './colorSamplers';

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();

  get length(): number {
    return this.values.size;
  }

  clear(): void {
    this.values.clear();
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

const context: ColorSamplerDocumentContext = {
  documentId: 'doc-1',
  documentName: 'Portrait',
  documentRevision: 8,
  layerId: 'layer-face',
  layerName: 'Face',
};

function createRecord(id: string, now = 100) {
  const record = createPinnedColorSampler(
    { hex: '#ABC', target: 'foreground', source: 'layer', sampleSize: 3, x: 12.4, y: 30.8 },
    context,
    { id, name: `Readout ${id}`, now },
  );

  if (!record) {
    throw new Error('Expected a valid pinned readout');
  }

  return record;
}

describe('pinned color samplers', () => {
  it('captures a normalized static readout with document and layer identity', () => {
    expect(createRecord('sample-1')).toEqual({
      id: 'sample-1',
      name: 'Readout sample-1',
      hex: '#aabbcc',
      target: 'foreground',
      source: 'layer',
      sampleSize: 3,
      x: 12,
      y: 31,
      documentId: 'doc-1',
      documentName: 'Portrait',
      documentRevision: 8,
      layerId: 'layer-face',
      layerName: 'Face',
      capturedAt: 100,
      updatedAt: 100,
    });
  });

  it('renames, removes, and refreshes a record from an explicit later picker snapshot', () => {
    const original = createRecord('sample-1');
    const renamed = renamePinnedColorSampler([original], original.id, '  Skin highlight  ');
    const refreshed = refreshPinnedColorSampler(
      renamed,
      original.id,
      { hex: '#123456', target: 'background', source: 'merged', sampleSize: 5, x: 44, y: 55 },
      { documentId: 'doc-2', documentName: 'Composite', documentRevision: 2, layerId: null, layerName: null },
      250,
    );

    expect(refreshed[0]).toMatchObject({
      id: 'sample-1',
      name: 'Skin highlight',
      hex: '#123456',
      target: 'background',
      source: 'merged',
      sampleSize: 5,
      x: 44,
      y: 55,
      documentId: 'doc-2',
      documentRevision: 2,
      capturedAt: 100,
      updatedAt: 250,
    });
    expect(removePinnedColorSampler(refreshed, original.id)).toEqual([]);
  });

  it('keeps the newest unique records within the persistence cap', () => {
    let records = [createRecord('existing')];

    for (let index = 0; index < MAX_PINNED_COLOR_SAMPLERS + 5; index += 1) {
      records = appendPinnedColorSampler(records, createRecord(`record-${index}`, index + 1));
    }

    expect(records).toHaveLength(MAX_PINNED_COLOR_SAMPLERS);
    expect(records[0]?.id).toBe(`record-${MAX_PINNED_COLOR_SAMPLERS + 4}`);
    expect(new Set(records.map((record) => record.id)).size).toBe(MAX_PINNED_COLOR_SAMPLERS);
  });

  it('round-trips a versioned localStorage payload and drops malformed or duplicate rows', () => {
    const storage = new MemoryStorage();
    const first = createRecord('first');
    const second = createRecord('second', 200);

    expect(persistPinnedColorSamplers([first, second], storage)).toBe(true);
    expect(JSON.parse(storage.getItem(PINNED_COLOR_SAMPLERS_STORAGE_KEY) ?? '{}')).toMatchObject({ version: 1 });
    expect(loadPinnedColorSamplers(storage)).toEqual([first, second]);

    storage.setItem(PINNED_COLOR_SAMPLERS_STORAGE_KEY, JSON.stringify({
      version: 1,
      records: [first, { ...first, name: 'Duplicate' }, { id: 'broken', hex: 'nope' }, second],
    }));

    expect(loadPinnedColorSamplers(storage).map((record) => record.id)).toEqual(['first', 'second']);
  });

  it('keeps a stored old default name unchanged and names new pins and nameless records Saved pick', () => {
    const storage = new MemoryStorage();
    const first = createRecord('first');
    storage.setItem(PINNED_COLOR_SAMPLERS_STORAGE_KEY, JSON.stringify({
      version: 1,
      records: [{ ...first, name: 'Pinned readout 2' }, { ...first, id: 'nameless', name: undefined }],
    }));

    const loaded = loadPinnedColorSamplers(storage);
    expect(loaded[0]!.name).toBe('Pinned readout 2');
    expect(loaded[1]!.name).toBe('Saved pick 2');
    expect(createPinnedColorSampler(
      { hex: '#ABC', target: 'foreground', source: 'layer', sampleSize: 3, x: 1, y: 2 }, context, { id: 'n', now: 1 },
    )?.name).toBe('Saved pick');
  });

  it('fails closed when storage is corrupt or unavailable', () => {
    const corrupt = new MemoryStorage();
    corrupt.setItem(PINNED_COLOR_SAMPLERS_STORAGE_KEY, '{not json');
    expect(loadPinnedColorSamplers(corrupt)).toEqual([]);

    const unavailable = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
    } as unknown as Storage;

    expect(loadPinnedColorSamplers(unavailable)).toEqual([]);
    expect(persistPinnedColorSamplers([createRecord('first')], unavailable)).toBe(false);
  });
});
