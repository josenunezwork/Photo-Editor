import { describe, expect, it } from 'vitest';
import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { commitCleanedSpecks } from '@/ui/canvas/find-specks-lazy/commitCleanedSpecks';
import { createCompatibleRegionTileDiffCommandParts } from './regionTileHistory';
import { healStrokeTileRects, type HealDab, HealStrokeDabs, HealStrokeSpacing, HealStrokeTiles } from './healStroke';

function tile(value: number, x = 0): RawTextureTileSnapshot {
  return { x, y: 0, width: 1, height: 1, glY: 0, role: 'resource-color', storage: 'rgba16f-float32', data: new Float32Array([value, value / 7, 0, 1]) };
}

describe('healing stroke', () => {
  it('captures a small, stable grid around overlapping dabs, including a clipped edge tile', () => {
    const first = healStrokeTileRects({ x: 202, y: 262, w: 61, h: 61 }, 270, 330);
    const second = healStrokeTileRects({ x: 209, y: 262, w: 61, h: 61 }, 270, 330);
    expect(first).toEqual(second);
    expect(first).toEqual([
      { x: 192, y: 256, width: 64, height: 64 },
      { x: 256, y: 256, width: 14, height: 64 },
      { x: 192, y: 320, width: 64, height: 10 },
      { x: 256, y: 320, width: 14, height: 10 },
    ]);
  });

  it('spaces overlapping dabs independently of event rate and carries distance around corners', () => {
    const sparse: { x: number; y: number }[] = [];
    const dense: { x: number; y: number }[] = [];
    const a = new HealStrokeSpacing({ x: 0, y: 0 }, 20);
    const b = new HealStrokeSpacing({ x: 0, y: 0 }, 20);
    a.extend({ x: 30, y: 0 }, (p) => sparse.push(p));
    for (let x = 1; x <= 30; x++) b.extend({ x, y: 0 }, (p) => dense.push(p));
    expect(sparse).toEqual(dense);
    expect(sparse.map((p) => p.x)).toEqual([4, 8, 12, 16, 20, 24, 28]);
    a.extend({ x: 30, y: 6 }, (p) => sparse.push(p));
    expect(sparse.slice(-2)).toEqual([{ x: 30, y: 2 }, { x: 30, y: 6 }]);
    a.extend({ x: 30, y: 6 }, () => { throw new Error('Stationary pointer produced a dab.'); });
  });

  it('retains one command for overlapping dabs, with exact float bytes for Undo and Redo', () => {
    const tiles = new HealStrokeTiles();
    const original = tile(0.1234567);
    const first = tile(0.4);
    const last = tile(0.8);
    tiles.append({ before: [original], after: [first], bytes: 32 });
    tiles.append({ before: [first, tile(0.2, 1)], after: [last, tile(0.7, 1)], bytes: 64 });
    const history = [];
    let live = [last, tile(0.7, 1)];
    history.push(createCompatibleRegionTileDiffCommandParts({ layerId: 'photo', kind: 'layer' }, tiles.diff(), () => ({
      restoreDrawableTilesChecked: (_layer, _kind, desired) => { live = [...desired]; },
    })));
    expect(history).toHaveLength(1);
    expect(tiles.diff().before).toHaveLength(2);
    history[0]!.undo();
    expect(new Uint8Array(live[0]!.data.buffer)).toEqual(new Uint8Array(original.data.buffer));
    history[0]!.redo();
    expect(new Uint8Array(live[0]!.data.buffer)).toEqual(new Uint8Array(last.data.buffer));
  });

  it('captures a before tile only for tiles the gesture has not changed yet', () => {
    const tiles = new HealStrokeTiles();
    const rects = [{ x: 0, y: 0, width: 1, height: 1 }, { x: 1, y: 0, width: 1, height: 1 }];
    const asked: number[][] = [];
    const capture = (wanted: readonly { x: number }[]) => {
      asked.push(wanted.map((rect) => rect.x));
      return wanted.map((rect) => tile(0.3, rect.x));
    };
    expect(tiles.before(rects, capture).map((t) => t.x)).toEqual([0, 1]);
    const after = tile(0.6);
    tiles.append({ before: [tile(0.3)], after: [after], bytes: 32 });
    const next = tiles.before(rects, capture);
    // Tile 0 is the very snapshot the last dab left; only tile 1 is read from the layer.
    expect(next[0]).toBe(after);
    expect(next[1]!.x).toBe(1);
    expect(asked).toEqual([[0, 1], [1]]);
    tiles.append({ before: [tile(0.3, 1)], after: [tile(0.5, 1)], bytes: 32 });
    expect(tiles.before(rects, () => { throw new Error('Nothing is left to capture.'); })).toHaveLength(2);
  });

  it('reports a short capture instead of padding it, and re-captures a tile whose grid changed', () => {
    const tiles = new HealStrokeTiles();
    tiles.append({ before: [tile(0.1)], after: [tile(0.2)], bytes: 32 });
    expect(tiles.before([{ x: 0, y: 0, width: 1, height: 1 }, { x: 1, y: 0, width: 1, height: 1 }], () => [])).toEqual([]);
    const asked: number[] = [];
    tiles.before([{ x: 0, y: 0, width: 2, height: 1 }], (wanted) => { asked.push(wanted.length); return [tile(0.2)]; });
    expect(asked).toEqual([1]);
  });

  it('discards a tile returned exactly to its initial state', () => {
    const tiles = new HealStrokeTiles();
    tiles.append({ before: [tile(0.1)], after: [tile(0.9)], bytes: 32 });
    tiles.append({ before: [tile(0.9)], after: [tile(0.1)], bytes: 32 });
    expect(tiles.diff()).toEqual({ before: [], after: [], bytes: 0 });
  });
});

describe('healing dab scheduling', () => {
  function queue() {
    const tasks: Array<() => void> = [];
    const trace: Array<number | string> = [];
    const dabs = new HealStrokeDabs(
      (point) => { trace.push(point.x); },
      () => { trace.push('rollback'); },
      (run) => { tasks.push(run); },
    );
    const spacing = new HealStrokeSpacing({ x: 0, y: 0 }, 20);
    spacing.extend({ x: 13, y: 0 }, (point) => dabs.append(point));
    return { dabs, tasks, trace, release: () => dabs.release(() => { trace.push('commit'); }) };
  }

  it('runs one ordered dab per task and publishes only after release and drain', () => {
    const { dabs, tasks, trace, release } = queue();
    expect(trace).toEqual([]);
    expect(tasks).toHaveLength(1);
    tasks.shift()!();
    expect(trace).toEqual([4]);
    release();
    expect(trace).toEqual([4]);
    dabs.append({ x: 16, y: 0 });
    tasks.shift()!();
    expect(trace).toEqual([4, 8]);
    tasks.shift()!();
    expect(trace).toEqual([4, 8, 12, 'commit']);
    expect(tasks).toEqual([]);
  });

  it('can settle a released stroke before another edit without replaying the posted dab', () => {
    const { dabs, tasks, trace, release } = queue();
    dabs.settleSync();
    expect(trace).toEqual([]);
    release();
    dabs.settleSync();
    expect(trace).toEqual([4, 8, 12, 'commit']);
    tasks.shift()!();
    expect(trace).toEqual([4, 8, 12, 'commit']);
  });

  it('discards posted work and a deferred commit when the stroke is cancelled', () => {
    const { dabs, tasks, trace, release } = queue();
    tasks.shift()!();
    release();
    dabs.cancel();
    tasks.shift()!();
    dabs.settleSync();
    expect(trace).toEqual([4]);
    expect(tasks).toEqual([]);
  });

  it('rolls back once after a failed dab and never publishes the partial stroke', () => {
    const tasks: Array<() => void> = [];
    const trace: string[] = [];
    const dabs = new HealStrokeDabs(
      () => { throw new Error('lost transaction'); },
      () => { trace.push('rollback'); },
      (run) => { tasks.push(run); },
    );
    dabs.append({ x: 4, y: 0 });
    dabs.append({ x: 8, y: 0 });
    dabs.release(() => { trace.push('commit'); });
    expect(tasks.shift()).toThrow('lost transaction');
    dabs.settleSync();
    expect(trace).toEqual(['rollback']);
    expect(tasks).toEqual([]);
  });

  describe('a dab done in steps', () => {
    function* dab(trace: (string | number)[], name: string, end: 'done' | 'stopped' = 'done'): HealDab {
      trace.push(`${name}1`);
      yield;
      trace.push(`${name}2`);
      return end;
    }
    function steps() {
      const tasks: (() => void)[] = [];
      const trace: (string | number)[] = [];
      const dabs = new HealStrokeDabs((point) => dab(trace, `d${point.x}-`), () => { trace.push('rollback'); }, (run) => { tasks.push(run); });
      return { dabs, tasks, trace };
    }

    it('starts under the press, goes on in later tasks and comes before the dabs drawn meanwhile', () => {
      const { dabs, tasks, trace } = steps();
      expect(dabs.press(dab(trace, 'p'))).toBeNull();
      dabs.append({ x: 4, y: 0 });
      dabs.release(() => { trace.push('commit'); });
      expect(trace).toEqual(['p1']);
      while (tasks.length) tasks.shift()!();
      expect(trace).toEqual(['p1', 'p2', 'd4-1', 'd4-2', 'commit']);
    });

    it('is finished at once when another edit cannot wait', () => {
      const { dabs, tasks, trace } = steps();
      dabs.press(dab(trace, 'p'));
      dabs.release(() => { trace.push('commit'); });
      dabs.settleSync();
      tasks.shift()!();
      expect(trace).toEqual(['p1', 'p2', 'commit']);
    });

    it('takes the stroke back when the press turns out not to heal at all', () => {
      const { dabs, tasks, trace } = steps();
      dabs.press(dab(trace, 'p', 'stopped'));
      dabs.release(() => { trace.push('commit'); });
      while (tasks.length) tasks.shift()!();
      expect(trace).toEqual(['p1', 'p2', 'rollback']);
    });
  });

  describe('going over a released stroke once more', () => {
    function again() {
      const { dabs, tasks, trace } = queue();
      while (tasks.length) tasks.shift()!();
      trace.length = 0;
      let end!: { done: () => void; fail: () => void };
      let signal!: AbortSignal;
      dabs.release(() => { trace.push('commit'); }, (given) => {
        signal = given;
        return new Promise<void>((resolve, reject) => { end = { done: resolve, fail: () => reject(new Error('lost')) }; });
      });
      return { dabs, trace, end, signal };
    }

    it('publishes when it is done, and takes the whole stroke back when it fails', async () => {
      const good = again();
      expect(good.trace).toEqual([]);
      good.end.done();
      await Promise.resolve();
      expect(good.trace).toEqual(['commit']);
      const bad = again();
      bad.end.fail();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(bad.trace).toEqual(['rollback']);
    });

    it('is asked before the waiting dabs, which are done only when it leaves the stroke to them', async () => {
      const taken = queue();
      taken.tasks.shift()!();
      const asked: number[][] = [];
      taken.dabs.release(() => { taken.trace.push('commit'); }, (_, waiting) => { asked.push(waiting.map((p) => p.x)); return Promise.resolve(); });
      taken.tasks.shift()!();
      await Promise.resolve();
      expect(asked).toEqual([[8, 12]]);
      expect(taken.trace).toEqual([4, 'commit']);
      const left = queue();
      left.dabs.release(() => { left.trace.push('commit'); }, (_, waiting) => { asked.push(waiting.map((p) => p.x)); return null; });
      while (left.tasks.length) left.tasks.shift()!();
      expect(asked.slice(1)).toEqual([[4, 8, 12]]);
      expect(left.trace).toEqual([4, 8, 12, 'commit']);
    });

    it('gives way to an edit that cannot wait', async () => {
      const { dabs, trace, end, signal } = again();
      dabs.settleSync();
      expect(signal.aborted).toBe(true);
      expect(trace).toEqual(['commit']);
      end.done();
      await Promise.resolve();
      expect(trace).toEqual(['commit']);
    });

    it('replays waiting dabs when off-thread analysis resolves false', async () => {
      const { dabs, tasks, trace } = queue();
      tasks.shift()!();
      dabs.release(() => { trace.push('commit'); }, () => Promise.resolve(false));
      tasks.shift()!();
      await Promise.resolve();
      while (tasks.length) tasks.shift()!();
      expect(trace).toEqual([4, 8, 12, 'commit']);
    });

    it('replays waiting dabs when settleSync interrupts off-thread analysis before takeover, and keeps draft after takeover', () => {
      const interrupted = queue();
      interrupted.tasks.shift()!();
      let aborted = false;
      interrupted.dabs.release(() => { interrupted.trace.push('commit'); }, (signal) => new Promise<boolean>(() => {
        signal.addEventListener('abort', () => { aborted = true; });
      }));
      interrupted.dabs.settleSync();
      expect(aborted).toBe(true);
      expect(interrupted.trace).toEqual([4, 8, 12, 'commit']);

      const drafted = queue();
      drafted.tasks.shift()!();
      drafted.dabs.release(() => { drafted.trace.push('commit'); }, () => {
        drafted.dabs.tookOver();
        return new Promise<boolean>(() => {});
      });
      drafted.dabs.settleSync();
      expect(drafted.trace).toEqual([4, 'commit']);
    });
  });

  it('changes only the pixels under a cleaned speck, down to the stored value, and puts all back when History refuses', () => {
    const w = 70, h = 66;
    // Values between two bytes: an 8-bit upload would round every one of them.
    const layer = Float32Array.from({ length: w * h * 4 }, (_, i) => (i % 4 === 3 ? 1 : (100.3 + (i % 7)) / 255));
    const original = layer.slice();
    type Box = { x: number; y: number; width: number; height: number };
    const eachRow = ({ x, y, width, height }: Box, visit: (from: number, to: number) => void) => {
      for (let row = 0; row < height; row += 1) visit(((y + height - 1 - row) * w + x) * 4, row * width * 4);
    };
    const capture = (rects: readonly Box[]) => rects.map((rect): RawTextureTileSnapshot => {
      const data = new Float32Array(rect.width * rect.height * 4);
      eachRow(rect, (from, to) => data.set(layer.subarray(from, from + rect.width * 4), to));
      return { ...rect, glY: h - rect.y - rect.height, role: 'resource-color', storage: 'rgba16f-float32', data };
    });
    const bridge = {
      captureDrawableTiles: (_id: string, _kind: string, _source: string, rects: readonly Box[]) => capture(rects),
      restoreDrawableTilesChecked: (_id: string, _kind: string, desired: readonly RawTextureTileSnapshot[]) => {
        for (const part of desired) eachRow(part, (to, from) => layer.set((part.data as Float32Array).subarray(from, from + part.width * 4), to));
      },
      applyImageRegion: (_id: string, _kind: string, _source: string, _w: number, _h: number, rect: { x: number; y: number; w: number; h: number }, bytes: Uint8Array) => {
        bytes.forEach((value, i) => { layer[((rect.y + Math.floor(i / 4 / rect.w)) * w + rect.x) * 4 + (i % (rect.w * 4))] = value / 255; });
        return true;
      },
    } as unknown as LayerResourceBridge;
    const read = (rect: { x: number; y: number; w: number; h: number }) => ({
      width: rect.w, height: rect.h,
      data: Uint8Array.from({ length: rect.w * rect.h * 4 }, (_, i) => Math.round(layer[((rect.y + Math.floor(i / 4 / rect.w)) * w + rect.x) * 4 + (i % (rect.w * 4))]! * 255)),
    });
    // Across a tile border, with one corner of the box outside the mask.
    const rect = { x: 62, y: 62, w: 4, h: 3 };
    const mask = Uint8Array.from({ length: 12 }, (_, i) => (i === 0 ? 0 : 1));
    const before = read(rect).data;
    const after = before.map((value, i) => (mask[i >> 2] && i % 4 < 3 ? 20 : value));
    const run = (accepted: boolean) => commitCleanedSpecks([{ plan: { surround: rect, rect, mask }, before, after }],
      { bridge, layerId: 'photo', size: { w, h }, read, commit: () => accepted });

    expect(() => run(false)).toThrow();
    expect(layer).toEqual(original);
    run(true);
    const changed = new Set<number>();
    layer.forEach((value, i) => { if (value !== original[i]) changed.add(i >> 2); });
    expect(changed.size).toBe(11);
    expect(changed.has(rect.y * w + rect.x)).toBe(false);
    expect(read(rect).data).toEqual(after);
  });
});
