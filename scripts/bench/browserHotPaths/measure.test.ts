// Guards the browser hot-path bench: in fast mode (one tiny synthetic frame per path) every whole-layer registry filter
// is either measured, with its `process` actually reached, or skipped with a reason, so a new registry entry without a
// row fails here; and every other path runs without throwing.
import { describe, expect, it } from 'vitest';

import { WHOLE_LAYER_FILTERS } from '@/ui/canvas/pixelOps/wholeLayerFilterRegistry';

import { allPaths, rankedTable, reachedRegistryIds, REGISTRY_META, runHotPathBench } from './measure';

describe('browserHotPaths bench', () => {
  it('measures or skips (with a reason) every whole-layer registry filter, and reaches each measured process', async () => {
    reachedRegistryIds.clear();
    const result = await runHotPathBench({ fast: true });
    const measured = new Set(result.rows.map(row => row.id));
    const skipped = new Map(result.skipped.map(s => [s.id, s.reason]));
    const registryIds = Object.keys(WHOLE_LAYER_FILTERS);
    expect(registryIds.length).toBeGreaterThan(0);
    for (const id of registryIds) {
      if (skipped.has(id)) {
        expect(skipped.get(id)!.trim().length, `${id} skip reason`).toBeGreaterThan(0);
        continue;
      }
      expect(measured.has(id), `${id} has no bench row`).toBe(true);
      expect(reachedRegistryIds.has(id), `${id}: the bench never reached its process`).toBe(true);
    }
    // Every measured registry id has metadata; the metadata table names no id the registry lacks.
    expect(Object.keys(REGISTRY_META).sort()).toEqual([...registryIds].sort());
    console.log(`reached ${reachedRegistryIds.size}/${registryIds.length} registry process functions; ${result.rows.length} rows`);

    for (const row of result.rows) {
      expect(row.error, `${row.id} threw`).toBeUndefined();
      expect(row.results.length, `${row.id} sizes`).toBe(1);
      expect(row.results[0]!.ms, `${row.id} ms`).not.toBeNull();
      expect(row.estRatio, `${row.id} ratio`).toBeGreaterThanOrEqual(1);
    }
    expect(result.rows.length).toBe(allPaths().length - result.skipped.length);
    const table = rankedTable(result);
    expect(table.split('\n').length).toBe(result.rows.length + 2);
  }, 120_000);
});
