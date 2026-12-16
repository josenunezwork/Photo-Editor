import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

import { createCompatibleRegionTileDiffCommandParts } from './regionTileHistory';
import {
  readRegionTileSpillRecord,
  resetRegionTileSpillStoreForTests,
  writeRegionTileSpillRecord,
} from './regionTileSpillStore';

function createMemoryOpfsNavigator(quotaAtClose = false) {
  const files = new Map<string, Uint8Array>();
  const abort = vi.fn(async () => undefined);
  const directory = {
    getDirectoryHandle: async () => directory,
    getFileHandle: async (name: string, options?: { create?: boolean }) => {
      if (!options?.create && !files.has(name)) {
        throw new Error(`Missing OPFS file ${name}`);
      }
      let pending = new Uint8Array(0);
      if (quotaAtClose && options?.create) files.set(name, pending);
      return {
        createWritable: async () => ({
          write: async (data: Uint8Array) => {
            pending = data.slice();
          },
          close: async () => {
            if (quotaAtClose) throw new DOMException('Injected quota refusal.', 'QuotaExceededError');
            files.set(name, pending);
          },
          abort,
        }),
        getFile: async () => ({
          arrayBuffer: async () => {
            const stored = files.get(name);
            if (!stored) throw new Error(`Missing OPFS file ${name}`);
            return stored.buffer.slice(stored.byteOffset, stored.byteOffset + stored.byteLength);
          },
        }) as unknown as File,
      };
    },
    removeEntry: async (name: string) => {
      files.delete(name);
    },
  };
  return {
    files,
    abort,
    navigator: {
      storage: {
        getDirectory: async () => directory,
      },
    },
  };
}

describe('regionTileSpillStore and spilled history replay', () => {
  beforeEach(() => {
    resetRegionTileSpillStoreForTests();
  });

  afterEach(() => {
    resetRegionTileSpillStoreForTests();
    vi.unstubAllGlobals();
  });

  it('prefers OPFS when available and falls back to IndexedDB when OPFS is absent', async () => {
    const opfs = createMemoryOpfsNavigator();
    vi.stubGlobal('navigator', opfs.navigator);
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);

    await expect(writeRegionTileSpillRecord('first-opfs', new Uint8Array([1, 2, 3, 4]))).resolves.toBe('opfs');
    expect(opfs.files.has('first-opfs.bin')).toBe(true);

    resetRegionTileSpillStoreForTests();
    vi.stubGlobal('navigator', {});
    await expect(writeRegionTileSpillRecord('second-idb', new Uint8Array([5, 6, 7, 8]))).resolves.toBe('idb');
  });

  it('aborts an OPFS writer on quota refusal, removes its empty spill, and preserves the reason', async () => {
    const opfs = createMemoryOpfsNavigator(true);
    vi.stubGlobal('navigator', opfs.navigator);
    vi.stubGlobal('indexedDB', undefined);
    await expect(writeRegionTileSpillRecord('quota-opfs', new Uint8Array([1, 2, 3, 4]))).resolves.toBe('quota');
    expect(opfs.abort).toHaveBeenCalledOnce();
    expect(opfs.files.size).toBe(0);
  });

  it('spills float32 and compressed mask tile diffs to OPFS and hydrates them on store undo/redo/jump', async () => {
    const opfs = createMemoryOpfsNavigator();
    vi.stubGlobal('navigator', opfs.navigator);

    const doc = createBlankDocument(32, 32, 'Spill session');
    const layerId = doc.layers[0]!.id;
    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState((state) => ({
      history: { ...state.history, maxMemoryBytes: 512 },
    }));

    let livePixels = new Float32Array([0.1, 0.2, 0.3, 1.0]);
    const bridge = {
      restoreDrawableTilesChecked: vi.fn((
        _targetLayerId: string,
        _kind: 'layer' | 'mask',
        desired: readonly RawTextureTileSnapshot[],
        expectedCurrent: readonly RawTextureTileSnapshot[],
      ) => {
        expect(Array.from(expectedCurrent[0]!.data)).toEqual(Array.from(livePixels));
        livePixels = (desired[0]!.data as Float32Array).slice();
      }),
    };

    const makeTile = (values: number[]): RawTextureTileSnapshot => ({
      role: 'resource-color',
      storage: 'rgba16f-float32',
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      glY: 0,
      data: new Float32Array(values),
    });

    // Metadata adjustment before strokes.
    useEditorStore.getState().setLayerOpacity(layerId, 0.8);

    const states = [
      [0.1, 0.2, 0.3, 1.0],
      [0.4, 0.5, 0.6, 1.0],
      [0.7, 0.8, 0.9, 1.0],
      [0.95, 0.85, 0.75, 1.0],
    ] as const;

    for (let step = 0; step < 3; step += 1) {
      const before = [makeTile([...states[step]!])];
      const after = [makeTile([...states[step + 1]!])];
      livePixels = new Float32Array(states[step + 1]!);
      // Pad with extra float tiles so each command is 384 bytes (> 512 cap across two commands).
      const paddedBefore = Array.from({ length: 12 }, (_, idx) => (
        idx === 0 ? before[0]! : { ...makeTile([idx, idx, idx, 1]), x: idx }
      ));
      const paddedAfter = Array.from({ length: 12 }, (_, idx) => (
        idx === 0 ? after[0]! : { ...makeTile([idx + 0.5, idx, idx, 1]), x: idx }
      ));
      const heavyParts = createCompatibleRegionTileDiffCommandParts(
        { layerId, kind: 'layer' },
        { before: paddedBefore, after: paddedAfter, bytes: 384 },
        () => bridge,
      );
      useEditorStore.getState().commitCompletedResourceCommand(
        `Paint ${step + 1}`,
        heavyParts.redo,
        heavyParts.undo,
        undefined,
        heavyParts.memoryBytes,
        { disposeRetainedSnapshots: heavyParts.dispose, spillController: heavyParts.spill },
      );
    }

    // The spill store is imported on first use, so the first OPFS writes land
    // after that import rather than within a fixed delay.
    await vi.waitFor(() => {
      expect(opfs.files.size).toBeGreaterThanOrEqual(2);
      expect(useEditorStore.getState().history.undoStack[1]?.spill?.needsHydration()).toBe(true);
    }, { timeout: 10_000 });

    const historyAfterStrokes = useEditorStore.getState().history;
    expect(historyAfterStrokes.undoStack.map((entry) => entry.label)).toEqual([
      'Change layer opacity',
      'Paint 1',
      'Paint 2',
      'Paint 3',
    ]);
    expect(useEditorStore.getState().historyMemoryWarning).toBeNull();
    expect(opfs.files.size).toBeGreaterThanOrEqual(2);
    expect(historyAfterStrokes.undoStack[1]!.spill?.needsHydration()).toBe(true);
    expect(historyAfterStrokes.undoStack[1]!.spill?.residentMemoryBytes()).toBe(0);

    // Jump all the way back to baseline (-1), which hydrates spilled strokes and replays them cleanly.
    useEditorStore.getState().jumpToHistory(-1);
    await vi.waitFor(() => {
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    });
    expect(Array.from(livePixels)).toEqual(Array.from(new Float32Array(states[0]!)));
    expect(useEditorStore.getState().document?.layers[0]?.opacity).toBe(1);

    // Jump forward to the final stroke again.
    useEditorStore.getState().jumpToHistory(3);
    await vi.waitFor(() => {
      expect(useEditorStore.getState().history.undoStack).toHaveLength(4);
    });
    expect(Array.from(livePixels)).toEqual(Array.from(new Float32Array(states[3]!)));
    expect(useEditorStore.getState().document?.layers[0]?.opacity).toBe(0.8);

    // Clearing history deletes spilled OPFS files.
    useEditorStore.getState().clearHistory();
    await vi.waitFor(() => {
      expect(opfs.files.size).toBe(0);
    });
  });

  it('skips value.buffer.slice in readIdbSpill when IDB returns an exact ArrayBuffer owner and slices subviews', async () => {
    vi.stubGlobal('navigator', {});
    const exactBytes = new Uint8Array([0x47, 0x55, 0x53, 0x31, 1, 2, 3, 4]);
    const oversized = new Uint8Array(64);
    oversized.set([9, 8, 7, 6], 12);
    const subviewBytes = oversized.subarray(12, 16);
    const rawArrayBuffer = new Uint8Array([10, 20, 30, 40]).buffer;
    const exactInt16 = new Int16Array([0x0102, 0x0304]);

    const storedByKey = new Map<string, unknown>([
      ['exact-u8', exactBytes],
      ['subview-u8', subviewBytes],
      ['raw-ab', rawArrayBuffer],
      ['exact-i16', exactInt16],
    ]);

    const fakeIdb = {
      open: () => {
        const req: Record<string, unknown> = {};
        const db = {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => undefined,
          close: () => undefined,
          transaction: () => {
            const tx: Record<string, unknown> = {
              objectStore: () => ({
                get: (key: string) => {
                  const getReq: Record<string, unknown> = {};
                  queueMicrotask(() => {
                    getReq.result = storedByKey.get(key);
                    (getReq.onsuccess as (() => void) | undefined)?.();
                    (tx.oncomplete as (() => void) | undefined)?.();
                  });
                  return getReq;
                },
              }),
            };
            return tx;
          },
        };
        queueMicrotask(() => {
          req.result = db;
          (req.onsuccess as (() => void) | undefined)?.();
        });
        return req;
      },
    };
    vi.stubGlobal('indexedDB', fakeIdb);

    const exactResult = await readRegionTileSpillRecord('exact-u8');
    expect(exactResult).toBe(exactBytes);
    expect(exactResult!.buffer).toBe(exactBytes.buffer);

    const subviewResult = await readRegionTileSpillRecord('subview-u8');
    expect(subviewResult).not.toBeNull();
    expect(subviewResult!.buffer).not.toBe(oversized.buffer);
    expect(subviewResult!.byteOffset).toBe(0);
    expect(subviewResult!.buffer.byteLength).toBe(4);
    expect(Array.from(subviewResult!)).toEqual([9, 8, 7, 6]);

    const abResult = await readRegionTileSpillRecord('raw-ab');
    expect(abResult).not.toBeNull();
    expect(abResult!.buffer).toBe(rawArrayBuffer);
    expect(Array.from(abResult!)).toEqual([10, 20, 30, 40]);

    const i16Result = await readRegionTileSpillRecord('exact-i16');
    expect(i16Result).not.toBeNull();
    expect(i16Result!.buffer).toBe(exactInt16.buffer);
    expect(i16Result!.byteLength).toBe(4);
  });
});
