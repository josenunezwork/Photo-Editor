/**
 * Guards the GPU-witnessed source readback cache, worker publication fence,
 * >200 ms busy overlay hint, and Escape cancellation for Magic Wand in
 * `useCanvasInteraction.ts`.
 *
 * Unlike the earlier revision-string preview cache, `SelectionSourceCache`
 * validates live `LayerResourceResidencyWitnessV1` and `CompositeReadbackWitnessV1`
 * witnesses on the compositor before reusing cached sRGB pixels, failing closed
 * whenever an uncommitted raster stroke mutates a texture or mask.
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
  expect(startIndex, `missing start anchor: ${start}`).toBeGreaterThan(-1);
  expect(endIndex, `missing end anchor after ${start}: ${end}`).toBeGreaterThan(startIndex);
  return source.slice(startIndex, endIndex);
}

describe('wand GPU-witnessed readback cache and worker wiring', () => {
  it('routes preview and commit readbacks through SelectionSourceCache without revision-only caching', () => {
    const preview = sliceRequired('const computeWandPreviewAt = useCallback', 'const computeWandPreviewAtRef');
    const commit = sliceRequired('const runWandSelect = useCallback', '// --- Magnetic lasso');

    expect(source).not.toContain('wandReadbackCacheRef');
    expect(preview).toContain('sourceCache.getCachedComposite(compositor, currentDocument)');
    expect(preview).toContain('sourceCache.getCachedLayer(compositor, layer)');
    expect(commit).toContain('sourceCache.readCompositeAsync(compositor, currentDocument, controller.signal)');
    expect(commit).toContain('sourceCache.readLayerAsync(compositor, layer, controller.signal)');
  });

  it('reuses a hover preview on click only for an exact pixel match with a live GPU witness', () => {
    const commit = sliceRequired('const runWandSelect = useCallback', '// --- Magnetic lasso');

    expect(commit).toContain('cachedPreview?.exact');
    expect(commit).toContain('cachedPreview.key === wandPreviewKey');
    expect(commit).toContain('cachedPreview.dedupePoint.x === sample.x');
    expect(commit).toContain('cachedPreview.dedupePoint.y === sample.y');
    expect(commit).toContain('witnessedSource && witnessedSource.sourceKey === cachedPreview.sourceKey');
  });

  it('re-verifies document identity and GPU source witness before publishing a worker selection', () => {
    const commit = sliceRequired('const runWandSelect = useCallback', '// --- Magnetic lasso');

    expect(commit).toContain('useEditorStore.getState().document !== currentDocument');
    expect(commit).toContain('sourceCache.getCachedComposite(compositor, currentDocument)?.sourceKey === source.sourceKey');
    expect(commit).toContain('sourceCache.getCachedLayer(compositor, layer)?.sourceKey === source.sourceKey');
    expect(commit).toContain('if (!witnessStillCurrent)');
    expect(commit).toContain('WAND_PROGRESS_HINT_DELAY_MS');
  });

  it('lets Escape cancel an in-flight wand selection before touching History', () => {
    const keydown = sliceRequired('const onKeyDown = (event: KeyboardEvent) => {', 'window.addEventListener(\'keydown\', onKeyDown);');

    expect(keydown).toContain("if (event.key === 'Escape' && wandSelectAbortRef.current)");
    expect(keydown).toContain('cancelActiveWandSelectRef.current()');
  });
});
