/**
 * F1 — the wand's source readback is cached for the hover preview and for
 * nothing else.
 *
 * Both wand readbacks end in a synchronous full-canvas `gl.readPixels` into a
 * fresh document-sized buffer (the merged one composites the whole document
 * first), and the preview scheduler runs one computation per animation frame
 * while the pointer moves. Caching it is a large interactive win and a small,
 * bounded correctness risk — but only while it stays on the preview: a stroke
 * can change GPU pixels without advancing `document.revision` (PERF1's
 * disclosed regression), so a cache shared with `runWandSelect` could commit a
 * real selection computed from stale pixels.
 *
 * jsdom cannot drive the WebGL2 compositor or a real pointer, so — as with
 * `spotHealBoundedWiring` — these pin the wiring that decides which call site
 * gets the cache. The selection maths itself is covered in
 * `src/tools/select/fuzzy.test.ts`.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'useCanvasInteraction.ts'),
  'utf8',
);

function sliceRequired(start: string, end: string): string {
  const startIndex = source.indexOf(start);
  const endIndex = source.indexOf(end, startIndex + start.length);
  expect(startIndex, `missing start anchor: ${start}`).toBeGreaterThanOrEqual(0);
  expect(endIndex, `missing end anchor after ${start}: ${end}`).toBeGreaterThan(startIndex);
  return source.slice(startIndex, endIndex);
}

describe('wand preview readback cache', () => {
  it('reads the cache only when the caller opts in, and keys it on the pixels it describes', () => {
    const compute = sliceRequired('const computeWandSelectionAt = useCallback', 'const computeWandSelectionAtRef');

    // Opt-in, defaulted off: a caller that says nothing gets a fresh readback.
    expect(compute).toContain('cacheReadback = false');
    expect(compute).toContain('const cachedReadback = cacheReadback ? wandReadbackCacheRef.current : null');
    expect(compute).toContain('cachedReadback?.key === readbackKey');
    // Every input the readback actually depends on has to be in the key.
    expect(compute).toContain('`${currentDocument.id}:${currentDocument.revision}:${layer.id}:${sample.source}`');
    expect(compute).toContain('wandReadbackCacheRef.current = sourcePixels ? { key: readbackKey, pixels: sourcePixels } : null');
  });

  it('gives the cache to the preview scheduler and withholds it from the commit path', () => {
    const scheduler = sliceRequired('const scheduler = createWandPreviewScheduler', 'wandPreviewSchedulerRef.current = scheduler');
    const commit = sliceRequired('const runWandSelect = useCallback', '// --- Magnetic lasso');

    expect(scheduler).toContain('computeWandSelectionAtRef.current(request.point, true)');
    // The committed selection must be computed from pixels read now. Passing
    // anything as a second argument here opts the commit into the cache.
    expect(commit).toContain('computeWandSelectionAt(docPoint)');
    expect(commit).not.toContain('wandReadbackCacheRef');
  });

  it('drops the retained readback wherever the cached outline is dropped', () => {
    const clear = sliceRequired('const clearWandPreview = useCallback', 'const wandPreviewKey = useMemo');

    expect(clear).toContain('wandPreviewCacheRef.current = null');
    expect(clear).toContain('wandReadbackCacheRef.current = null');
  });
});
