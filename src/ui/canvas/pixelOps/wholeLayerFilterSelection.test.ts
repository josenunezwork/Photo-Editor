import { describe, expect, it, vi } from 'vitest';
import { executeProjectBatchTarget, prepareProjectBatchExecution } from '@/lib/automation/project/jobs/projectBatchExecutor';
import { buildProjectBatchSubmission } from '@/lib/automation/project/jobs/projectBatchPlan';
import { parseEditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { AUTOMATION_PHOTO_ACTIONS, type AutomationPhotoActionId, type AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import { runAutomationRecipe, type AutomationRuntime } from '@/lib/automation/recipe/runtime';
import type { LibraryProject } from '@/lib/library/types';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';
import { createRasterLayer, type Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { menuPhotoActionCommand } from '@/ui/layout/menuPhotoActionCommand';
import { createWholeLayerFilterActions } from './wholeLayerFilterActions';
import type { WholeLayerFilterMethod } from './wholeLayerFilterCatalog';
import { mergeInsideSelection } from './wholeLayerFilterMerge';
import { WHOLE_LAYER_FILTERS } from './wholeLayerFilterRegistry';
import { resolveWholeLayerFilterParams } from './wholeLayerFilterResolvedParams';
import { wholeLayerFilterCoverage } from './wholeLayerFilterSelection';

const W = 12, H = 8;
const PARAMS = { patchRadius: 2, searchRadius: 5, h: 32 };
const layerAt = (x: number, y: number, w = W, h = H) => createRasterLayer({ name: 'Photo', width: w, height: h, offset: { x, y } });

/** Columns 4..7 selected, with a feathered column on each side. */
function feathered(width = W, height = H): Selection {
  const data = new Float32Array(width * height);
  for (let i = 0; i < data.length; i += 1) data[i] = [0, 0, 0, 0.5, 1, 1, 1, 1, 0.5, 0, 0, 0][i % width] ?? 0;
  return { id: 's', width, height, data, bounds: { x: 3, y: 0, w: 6, h: height } } as Selection;
}

/** Hard rectangular selection on [x0, x0+w) x [y0, y0+h). */
function rectSelection(docW: number, docH: number, x0: number, y0: number, rw: number, rh: number): Selection {
  const data = new Float32Array(docW * docH);
  for (let y = y0; y < y0 + rh; y += 1) {
    for (let x = x0; x < x0 + rw; x += 1) {
      data[y * docW + x] = 1;
    }
  }
  return { id: 'rect', width: docW, height: docH, data, bounds: { x: x0, y: y0, w: rw, h: rh } } as Selection;
}

const solid = (value: number, alpha = 255) => {
  const data = new Uint8ClampedArray(W * H * 4).fill(value);
  for (let i = 3; i < data.length; i += 4) data[i] = alpha;
  return data;
};

/** Small structured fixture with colour steps and edges so every filter modifies pixels inside and outside the selection. */
function structuredFixture(width = 36, height = 28): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const checker = ((x >> 1) + (y >> 1)) & 1;
      const band = x < width / 2 ? 40 : 210;
      data[i] = (band + (checker ? 35 : -25) + x * 2) & 255;
      data[i + 1] = ((y * 9 + (checker ? 60 : 15)) % 240) + 10;
      data[i + 2] = (230 - x * 4 + (checker ? 20 : -20)) & 255;
      data[i + 3] = 255;
    }
  }
  return data;
}

/** The 11 filters enabled by mb-filterselect (excludes denoiseImage, which already had savedDefaults). */
const ELEVEN_CLIPPED_FILTERS = [
  'surfaceBlur',
  'anisotropicSmooth',
  'tvDenoise',
  'medianDenoise',
  'inkSketch',
  'oilPaintImage',
  'halftoneImage',
  'crosshatchImage',
  'generateNormalMap',
  'superpixelMosaic',
  'lowPolyImage',
] as const satisfies readonly WholeLayerFilterMethod[];

/** All 12 filters switched on to clip to the active selection (11 here + denoiseImage from mb-denoise). */
const CLIPPED_FILTERS = [...ELEVEN_CLIPPED_FILTERS, 'denoiseImage'] as const satisfies readonly WholeLayerFilterMethod[];

function photoActionIdFor(method: WholeLayerFilterMethod): AutomationPhotoActionId {
  const entry = AUTOMATION_PHOTO_ACTIONS.find((item) => item.method === method);
  if (!entry) throw new Error(`Missing AUTOMATION_PHOTO_ACTIONS entry for ${method}`);
  return entry.id;
}

/**
 * Mirrors CanvasView's `runWholeLayerPixelOp` + `createWholeLayerFilterActions` wiring over a
 * real in-memory raster layer and active selection, returning the exact pixels written back.
 */
function createLivePixelFilterHarness(initial: Uint8ClampedArray, width: number, height: number, layer: Layer, selection: Selection | null) {
  let pixels: Uint8ClampedArray = initial.slice();
  let revision = 1;
  const actions = createWholeLayerFilterActions(async (_entry, method, params, selectionScope) => {
    const coverage = wholeLayerFilterCoverage(method, selectionScope, layer, { width, height }, selection);
    if (coverage === 'none') {
      return { documentRevisionAfter: revision, documentRevisionBefore: revision, reason: 'The selection does not overlap the active layer.', sideEffect: 'document', status: 'no-op' };
    }
    const resolved = resolveWholeLayerFilterParams(method, params);
    const filtered = WHOLE_LAYER_FILTERS[method].process({ width, height, data: pixels.slice() }, resolved);
    pixels = coverage === 'whole'
      ? new Uint8ClampedArray(filtered.data)
      : mergeInsideSelection(pixels.slice(), filtered.data, width, coverage);
    const before = revision;
    revision += 1;
    return { documentRevisionAfter: revision, documentRevisionBefore: before, sideEffect: 'document', status: 'applied' };
  });
  return { actions, getPixels: () => pixels };
}

const TEST_MUTATION_AUTHORITY = Object.freeze({
  assertActive: () => undefined,
  isolationToken: Object.freeze({}) as never,
});

const UNCLIPPED_FILTERS = [
  'adaptiveEqualize',
  'dehazeImage',
  'pixelSortImage',
  'quantizeColors',
  'ditherImage',
  'retinexImage',
  'stippleImage',
  'cannyEdges',
  'pixelArtImage',
  'equalizeImage',
] as const;

describe('keeping a whole-layer filter inside the selection', () => {
  it('changes nothing outside, everything inside, and half of a half-selected pixel', () => {
    const coverage = wholeLayerFilterCoverage('denoiseImage', 'selection', layerAt(0, 0), { width: W, height: H }, feathered());
    if (typeof coverage === 'string') throw new Error(coverage);
    const out = mergeInsideSelection(solid(100), solid(200), W, coverage);
    const row = Array.from({ length: W }, (_, x) => out[(3 * W + x) * 4]);
    expect(row).toEqual([100, 100, 100, 150, 200, 200, 200, 200, 150, 100, 100, 100]);
  });

  it('follows a moved or smaller layer, ignores layer mask presence, and reports a selection that misses it', () => {
    const coverage = wholeLayerFilterCoverage('surfaceBlur', 'selection', layerAt(3, 0), { width: W, height: H }, feathered());
    expect(coverage).toMatchObject({ rect: { x: 0, w: 6 } });
    // Smaller layer inside a larger document
    const small = layerAt(8, 6, 10, 8);
    const docSel = rectSelection(30, 24, 10, 8, 4, 4);
    expect(wholeLayerFilterCoverage('surfaceBlur', 'selection', small, { width: 10, height: 8 }, docSel))
      .toMatchObject({ rect: { x: 2, y: 2, w: 4, h: 4 } });
    // Masked layer clips to the active selection identically
    const masked = createRasterLayer({ name: 'Masked', width: W, height: H, hasMask: true, maskEnabled: true });
    expect(wholeLayerFilterCoverage('surfaceBlur', 'selection', masked, { width: W, height: H }, feathered()))
      .toMatchObject({ rect: { x: 3, w: 6 } });
    // Selection missing the layer
    expect(wholeLayerFilterCoverage('surfaceBlur', 'selection', layerAt(20, 0), { width: W, height: H }, feathered())).toBe('none');
  });

  it('covers the whole layer with no selection, for whole scope, saved recipes, and whole-layer filters', async () => {
    const size = { width: W, height: H };
    expect(wholeLayerFilterCoverage('denoiseImage', 'selection', layerAt(0, 0), size, null)).toBe('whole');
    expect(wholeLayerFilterCoverage('oilPaintImage', 'whole', layerAt(0, 0), size, feathered())).toBe('whole');
    expect(wholeLayerFilterCoverage('oilPaintImage', 'whole', layerAt(20, 0), size, feathered())).toBe('whole');
    // Saved recipes (`savedKernel`) fail closed to whole-layer scope even if `'selection'` is passed.
    const seenScopes: string[] = [];
    const savedActions = createWholeLayerFilterActions(async (_entry, method, _params, selectionScope) => {
      seenScopes.push(selectionScope);
      expect(wholeLayerFilterCoverage(method, selectionScope, layerAt(0, 0), size, feathered())).toBe('whole');
      return { documentRevisionAfter: 2, documentRevisionBefore: 1, sideEffect: 'document', status: 'applied' };
    });
    await savedActions.denoiseImage(undefined, { ...PARAMS, savedKernel: 1 }, 'selection');
    expect(seenScopes).toEqual(['whole']);
    for (const method of UNCLIPPED_FILTERS) {
      expect(wholeLayerFilterCoverage(method, 'selection', layerAt(0, 0), size, feathered()), method).toBe('whole');
    }
  });

  it('does not let the colour of a transparent pixel into a feathered blend', () => {
    const coverage = wholeLayerFilterCoverage('denoiseImage', 'selection', layerAt(0, 0), { width: W, height: H }, feathered());
    if (typeof coverage === 'string') throw new Error(coverage);
    const out = mergeInsideSelection(solid(0, 0), solid(200, 255), W, coverage);
    expect(Array.from(out.subarray(3 * 4, 4 * 4))).toEqual([200, 200, 200, 128]);
  });

  it.each(CLIPPED_FILTERS)('%s: filter window Apply clips output to the selection and leaves every exterior channel byte-identical', async (method) => {
    const width = 36, height = 28;
    const src = structuredFixture(width, height);
    const layer = layerAt(0, 0, width, height);
    const selection = rectSelection(width, height, 10, 6, 16, 14);
    const defaults = WHOLE_LAYER_FILTER_PARAMS[method].defaults;
    const harness = createLivePixelFilterHarness(src, width, height, layer, selection);

    const outcome = await harness.actions[method](undefined, defaults, 'selection');
    expect(outcome.status).toBe('applied');
    const merged = harness.getPixels();

    let changedOutside = 0;
    let changedInside = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const inside = selection.data[y * width + x]! > 0;
        const at = (y * width + x) * 4;
        for (let c = 0; c < 4; c += 1) {
          if (merged[at + c] !== src[at + c]) {
            if (inside) changedInside += 1;
            else changedOutside += 1;
          }
        }
      }
    }
    expect(changedOutside, `${method} must not change any pixel outside selection`).toBe(0);
    expect(changedInside, `${method} must still change pixels inside selection`).toBeGreaterThan(0);
  });

  it.each(ELEVEN_CLIPPED_FILTERS)('%s: project batch over a saved snapshot with a leftover selection gives main whole-layer pixels', async (method) => {
    const width = 36, height = 28;
    const src = structuredFixture(width, height);
    const mainPixels = WHOLE_LAYER_FILTERS[method].process(
      { width, height, data: src.slice() },
      resolveWholeLayerFilterParams(method, WHOLE_LAYER_FILTER_PARAMS[method].defaults),
    ).data;

    // Test both a partial overlapping selection and a disjoint selection that misses the active layer.
    const cases = [
      { label: 'partial', layer: layerAt(0, 0, width, height), selection: rectSelection(width, height, 10, 6, 16, 14) },
      { label: 'disjoint', layer: layerAt(40, 0, width, height), selection: rectSelection(80, 40, 0, 0, 12, 12) },
    ] as const;

    for (const { label, layer, selection } of cases) {
      let reopenedSelection: Selection | null = null;
      const harness = createLivePixelFilterHarness(src, width, height, layer, selection);
      const recipe: AutomationRecipe = {
        id: `batch-${method}-${label}`,
        name: `Batch ${method}`,
        description: 'Replay photo action on saved project version.',
        loop: 'product-cleanup',
        tags: ['test'],
        steps: [
          { type: 'apply-photo-action', action: photoActionIdFor(method) },
          { type: 'export', export: { format: 'png', fileSuffix: 'filtered' } },
        ],
      };
      const project: LibraryProject = {
        id: 'project-1',
        name: 'Saved Versions',
        createdAt: 1,
        updatedAt: 42,
        documents: [{
          id: 'doc-a',
          title: 'photo.png',
          width,
          height,
          layerCount: 1,
          thumbnail: null,
          addedAt: 1,
          source: { kind: 'snapshot', tileDocumentId: 'tile-a' },
        }],
      };
      const submission = buildProjectBatchSubmission({
        dedupeKey: `leftover-${method}-${label}`,
        projectId: project.id,
        projectUpdatedAt: project.updatedAt,
        documentRefIds: ['doc-a'],
        recipe,
      }, project);
      const runtime = {
        retainProjectResult: async () => ({ tileDocumentId: 'tile-out', projectUpdatedAt: 43 }),
        actions: {
          ...harness.actions,
          exportComposite: vi.fn(async () => undefined),
          fitToWindow: vi.fn(),
          resizeCanvas: vi.fn(),
          withTransientImageDocument: vi.fn(),
          // Reopens the saved snapshot WITH its leftover active selection intact.
          withTransientLibrarySnapshotDocument: async (_req: { tileDocumentId: string; title: string }, callback: (lease: import('@/lib/automation/agent/canvasPort').AutomationTransientDocumentLease) => Promise<unknown>) => {
            reopenedSelection = selection;
            return callback({
              assertActive: () => undefined,
              documentId: 'reopened-snapshot',
              leaseId: 'lease-1',
              mutationAuthority: TEST_MUTATION_AUTHORITY,
              sourceDocumentId: null,
              sourceTabId: 'tab-0',
              tabId: 'tab-1',
            });
          },
        },
        editor: { getDocumentName: () => 'photo.png', hasDocument: () => true },
      } as unknown as AutomationRuntime;

      const result = await executeProjectBatchTarget(
        prepareProjectBatchExecution(submission.plan, project),
        'doc-a',
        { runtime, materialization: { loadSnapshotFile: async () => new File(['saved'], 'photo.png') } },
      );

      expect(reopenedSelection, `${method} (${label}) reopened with leftover selection`).toBe(selection);
      expect(result.run.result.files[0]?.result.steps[0]?.status, `${method} (${label}) must apply`).toBe('ran');
      expect(harness.getPixels(), `${method} (${label}) must match main whole-layer pixels byte-for-byte`).toEqual(mainPixels);
    }
  });

  it.each(ELEVEN_CLIPPED_FILTERS)('%s: recipe on an open photo with an active selection gives main whole-layer pixels', async (method) => {
    const width = 36, height = 28;
    const src = structuredFixture(width, height);
    const layer = layerAt(0, 0, width, height);
    const selection = rectSelection(width, height, 10, 6, 16, 14);
    const mainPixels = WHOLE_LAYER_FILTERS[method].process(
      { width, height, data: src.slice() },
      resolveWholeLayerFilterParams(method, WHOLE_LAYER_FILTER_PARAMS[method].defaults),
    ).data;

    const harness = createLivePixelFilterHarness(src, width, height, layer, selection);
    const recipe: AutomationRecipe = {
      id: `open-recipe-${method}`,
      name: `Open photo ${method}`,
      description: 'Run photo action recipe on open document with active selection.',
      loop: 'product-cleanup',
      tags: ['test'],
      steps: [{ type: 'apply-photo-action', action: photoActionIdFor(method) }],
    };
    const runtime = {
      actions: {
        ...harness.actions,
        exportComposite: vi.fn(async () => undefined),
        fitToWindow: vi.fn(),
        resizeCanvas: vi.fn(),
      },
      editor: { getDocumentName: () => 'open-photo.png', hasDocument: () => true },
    } as unknown as AutomationRuntime;

    const result = await runAutomationRecipe(recipe, runtime);
    expect(result.steps[0]?.status).toBe('ran');
    expect(harness.getPixels(), `${method} open-photo recipe must match main pixels byte-for-byte`).toEqual(mainPixels);
  });

  it('runs headless parameterized run-editor-command on the whole layer even when a selection is active', async () => {
    const width = 36, height = 28;
    const src = structuredFixture(width, height);
    const layer = layerAt(0, 0, width, height);
    const selection = rectSelection(width, height, 10, 6, 16, 14);
    const defaults = WHOLE_LAYER_FILTER_PARAMS.oilPaintImage.defaults;
    const mainPixels = WHOLE_LAYER_FILTERS.oilPaintImage.process(
      { width, height, data: src.slice() },
      resolveWholeLayerFilterParams('oilPaintImage', defaults),
    ).data;

    const parsed = parseEditorCommandParameters(WHOLE_LAYER_FILTER_PARAMS.oilPaintImage.params, defaults);
    if (!parsed.ok) throw new Error('Invalid fixture.');
    const harness = createLivePixelFilterHarness(src, width, height, layer, selection);
    const command = menuPhotoActionCommand(harness.actions, vi.fn(), 'oilPaintImage', 'Painterly');

    await command(parsed.value);
    expect(harness.getPixels()).toEqual(mainPixels);
  });

  it('still reads real exterior neighbours across the selection edge for spatial filters', () => {
    const width = 20, height = 12;
    const makeWithRightHalf = (rightValue: number) => {
      const data = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const at = (y * width + x) * 4;
          const v = x < 10 ? 100 : rightValue;
          data[at] = v; data[at + 1] = v; data[at + 2] = v; data[at + 3] = 255;
        }
      }
      return data;
    };
    const selection = rectSelection(width, height, 0, 0, 10, height);
    const layer = layerAt(0, 0, width, height);
    const params = resolveWholeLayerFilterParams('surfaceBlur', { radius: 4, rangeSigma: 60 });
    const coverage = wholeLayerFilterCoverage('surfaceBlur', 'selection', layer, { width, height }, selection);
    if (typeof coverage === 'string') throw new Error(`expected coverage object, got ${coverage}`);

    const a = makeWithRightHalf(100);
    const b = makeWithRightHalf(140);
    const outA = mergeInsideSelection(a.slice(), WHOLE_LAYER_FILTERS.surfaceBlur.process({ width, height, data: a.slice() }, params).data, width, coverage);
    const outB = mergeInsideSelection(b.slice(), WHOLE_LAYER_FILTERS.surfaceBlur.process({ width, height, data: b.slice() }, params).data, width, coverage);
    // Pixel (9, 6) is inside the selection, right on the edge: its neighbour at x=10 (outside) must influence it.
    const edgeIdx = (6 * width + 9) * 4;
    expect(outB[edgeIdx]!).toBeGreaterThan(outA[edgeIdx]!);
    // Pixel (10, 6) is outside the selection: it must remain exact to its own input.
    const outsideIdx = (6 * width + 10) * 4;
    expect(outB[outsideIdx]).toBe(140);
  });

  it('matches every filter dialog promise (selectionClippable) to its real clipping switch (clipsToSelection)', () => {
    for (const [method, table] of Object.entries(WHOLE_LAYER_FILTER_PARAMS)) {
      expect(Boolean(table.clipsToSelection), method).toBe(table.selectionClippable);
    }
    expect(WHOLE_LAYER_FILTER_PARAMS.pixelSortImage.selectionClippable).toBe(false);
    expect(WHOLE_LAYER_FILTER_PARAMS.pixelSortImage.clipsToSelection).toBeUndefined();
  });
});
