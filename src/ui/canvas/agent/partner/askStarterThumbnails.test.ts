import { describe, expect, it, vi } from 'vitest';

import { createAdjustmentNode } from '@/engine/ops/registry';
import { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { CREATIVE_ASSIGNMENT_COMPILER_V1 } from '@/lib/automation/agent/creativePartner/ownedGraphCompiler';
import { analysePhotoStatistics, type PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { createBlankDocument, createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import { ASK_MORE_MOODS, ASK_STARTERS, ASK_SUBJECT_STARTERS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { createCreativePartnerSelectionNeutralCompilerV1 } from '@/ui/canvas/agent/creativePartnerSelectionContext';

import {
  measureAskStarterDifference,
  measureAskStarterNeed,
  rankAskStarterLooks,
  chooseAskStarterCrop,
  askStarterModelKey,
  askStarterPhotoContentKey,
  compileAskBackgroundStarterDocumentV1,
  compileAskStarterDocumentV1,
  computeAskStarterFallbackStatistics,
  renderAskQuickVersionV1,
  renderAskStarterThumbnailsBatchV1,
  resampleAskStarterBackgroundMaskV1,
  type AskStarterWorkingCutoutV1,
  type CreativePartnerStarterThumbnailRenderer,
} from './askStarterThumbnails';

const CLICK_COMPILER = createCreativePartnerSelectionNeutralCompilerV1(CREATIVE_ASSIGNMENT_COMPILER_V1);

function unbalancedPhotoStats(): PhotoStatistics {
  const rgba = new Uint8Array(64 * 64 * 4);
  for (let index = 0; index < 64 * 64; index += 1) {
    const offset = index * 4;
    // Slightly dark, cool-cast scene so Enhance proposes real exposure and warmth corrections.
    rgba[offset] = 36;
    rgba[offset + 1] = 44;
    rgba[offset + 2] = 62;
    rgba[offset + 3] = 255;
  }
  const stats = analysePhotoStatistics(rgba);
  if (!stats) throw new Error('Expected photo statistics');
  return stats;
}

describe('Ask starter thumbnail compiler and batch runner', () => {
  it('compiles every starter and mood with the exact operation list and scaled parameters a click drafts', () => {
    const baseLayer = createRasterLayer({ id: 'base-photo', name: 'Photo', width: 4000, height: 3000 });
    const document = createDocument({ id: 'doc-12mp', name: 'Photo', width: 4000, height: 3000, layers: [baseLayer] });
    const stats = unbalancedPhotoStats();
    const allStarters = [...ASK_STARTERS, ...ASK_MORE_MOODS];

    for (const starter of allStarters) {
      const thumbDoc = compileAskStarterDocumentV1(document, starter.text, stats);
      expect(thumbDoc, `starter "${starter.label}" should compile`).not.toBeNull();

      const interpreted = interpretCreativeAssignmentLocallyV1({
        attempt: {
          sessionId: 'click-session',
          assignmentId: 'click-assignment',
          intentRevision: 1,
          workEpoch: 1,
          attemptId: 'click-attempt',
          source: {
            documentId: document.id,
            revision: document.revision,
            replacementEpoch: 0,
            historyEpoch: 0,
            resourceGeneration: 1,
            rendererGeneration: 1,
            width: document.width,
            height: document.height,
            sourceDigest: '0'.repeat(64),
            sourceDigestAlgorithm: 'sha256-native-source-v1',
            sourceTier: 'S1',
          },
          parentBranchId: null,
          origin: 'local',
        },
        brief: {
          version: 'creative-assignment-v1',
          assignmentId: 'click-assignment',
          originalText: starter.text,
          intentRevision: 1,
          involvement: 'collaborate',
          context: null,
          clauses: [],
        },
        graph: { version: 'creative-assignment-graph-v1', sourceDigest: '0'.repeat(64), operations: [], regions: [], protection: null },
        currentDraft: null,
        scope: { kind: 'whole-photo' },
        text: starter.text,
        photoStatistics: stats,
      });
      expect(interpreted.code).toBe('interpreted');
      if (interpreted.code !== 'interpreted') continue;

      const clickCompiled = CLICK_COMPILER.compile({
        sourceDocument: document,
        anchorDocument: document,
        graph: interpreted.graph,
        regions: [],
        attemptOrigin: 'local',
        documentUnitInstanceIds: interpreted.graph.operations.map(op => op.instanceId),
        ownedIds: {
          strategy: 'masked-adjustment-v1',
          baseLayerId: baseLayer.id,
          adjustmentLayerId: null,
          protectionLayerId: null,
          globalEffects: interpreted.graph.operations.map((op, index) => ({
            instanceId: op.instanceId,
            effectId: `click-effect-${index}`,
          })),
          regionAdjustments: [],
        },
      });
      expect(clickCompiled.code).toBe('compiled');
      if (clickCompiled.code !== 'compiled' || !thumbDoc) continue;

      const stripIds = (effects: typeof baseLayer.effects) =>
        effects.map(effect => ({ type: effect.type, enabled: effect.enabled, params: effect.params }));
      expect(stripIds(thumbDoc.layers[0]!.effects)).toEqual(stripIds(clickCompiled.document.layers[0]!.effects));
    }
  });

  it('preserves multi-layer S3 backdrop compilation and live selection clipping without mutating the document', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 2400, height: 1800 });
    const top = createRasterLayer({ id: 'top', name: 'Overlay', width: 2400, height: 1800 });
    const selectionData = new Float32Array(2400 * 1800);
    selectionData.fill(1, 0, 2400 * 900);
    const selection = { id: 'half-sel', width: 2400, height: 1800, data: selectionData, bounds: { x: 0, y: 0, w: 2400, h: 900 }, feather: 0 };
    const document = { ...createDocument({ id: 'doc-s3', name: 'Layered', width: 2400, height: 1800, layers: [base, top] }), selection };

    const compiled = compileAskStarterDocumentV1(document, 'cinematic', null);
    expect(compiled).not.toBeNull();
    expect(compiled!.layers).toHaveLength(3);
    expect(compiled!.layers[2]!.type).toBe('adjustment');
    expect(compiled!.selection).toBe(selection);
    expect(document.layers).toHaveLength(2);
    expect(document.layers[0]!.effects).toHaveLength(0);
  });

  it('downsamples 2x-DPR thumbnail readbacks before computing fallback photo statistics', () => {
    const document = createBlankDocument(4000, 3000);
    const width = 320;
    const height = 240;
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      data[i * 4] = 40;
      data[i * 4 + 1] = 48;
      data[i * 4 + 2] = 68;
      data[i * 4 + 3] = 255;
    }
    const stats = computeAskStarterFallbackStatistics(document, { width, height, data });
    expect(stats).not.toBeNull();
    expect(stats!.sampleCount).toBeGreaterThan(0);
  });

  it('yields off the critical path, shares one sampler, writes no History, and disposes GL resources on completion and abort', async () => {
    const document = createBlankDocument(4000, 3000);
    const history = createHistoryState();
    useEditorStore.setState({ document, history });
    const initialDocument = useEditorStore.getState().document;
    const initialUndoLength = useEditorStore.getState().history.undoStack.length;

    const sampleCalls: number[] = [];
    const disposeCalls: number[] = [];
    const createSampler = vi.fn(() => {
      let disposed = false;
      return {
        scale: 320 / 4000,
        width: 320,
        height: 240,
        sample: vi.fn((variant: typeof document) => {
          expect(disposed).toBe(false);
          sampleCalls.push(variant.layers[0]!.effects.length);
          const data = new Uint8Array(4 * 4 * 4);
          data.fill(variant === document ? 90 : 160);
          for (let index = 3; index < data.length; index += 4) data[index] = 255;
          return { width: 4, height: 4, data };
        }),
        dispose: vi.fn(() => {
          disposed = true;
          disposeCalls.push(1);
        }),
      };
    });
    const renderer: CreativePartnerStarterThumbnailRenderer = {
      createDraftThumbnailSampler: createSampler,
      getSourceRevision: () => 1,
      resources: { getTexture: () => ({}), getMaskGeneration: () => 0 },
    };

    const events: string[] = [];
    const onRanked = vi.fn();
    const abort = new AbortController();
    const promise = renderAskStarterThumbnailsBatchV1({
      source: { document, renderer, contentKey: askStarterPhotoContentKey(document, renderer) },
      starters: ASK_STARTERS.slice(0, 6),
      dpr: 2,
      sliceSize: 2,
      signal: abort.signal,
      encodePixels: pixels => `data:image/test;v=${pixels.data[0]}`,
      onRanked,
      onPlain: url => events.push(`plain:${url}`),
      onLook: (text, url) => events.push(`look:${text}:${url}`),
    });

    // Nothing runs synchronously in the caller's turn, keeping Ask open and typable immediately.
    expect(createSampler).not.toHaveBeenCalled();
    expect(events).toEqual([]);

    await promise;

    expect(createSampler).toHaveBeenCalledTimes(1);
    expect(createSampler).toHaveBeenCalledWith(document, 320);
    expect(events[0]).toBe('plain:data:image/test;v=90');
    expect(events.slice(1)).toHaveLength(6);
    expect(onRanked).toHaveBeenCalledOnce();
    expect(onRanked.mock.calls[0]![0]).toHaveLength(1);
    expect(events.filter(event => event.endsWith(':null'))).toHaveLength(5);
    // The tile shows the look on the whole photo: no before half, so its first pixel is the look's, not the plain 90.
    expect(events.slice(1).find(event => !event.endsWith(':null'))).not.toMatch(/;v=90$/u);
    expect(disposeCalls).toHaveLength(1);
    expect(useEditorStore.getState().document).toBe(initialDocument);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(initialUndoLength);

    // Mid-batch abort also frees the sampler immediately.
    const abortMid = new AbortController();
    const midPromise = renderAskStarterThumbnailsBatchV1({
      source: { document, renderer, contentKey: askStarterPhotoContentKey(document, renderer) },
      starters: ASK_STARTERS,
      dpr: 1,
      sliceSize: 2,
      signal: abortMid.signal,
      encodePixels: pixels => `data:image/test;v=${pixels.data[0]}`,
      onLook: text => {
        if (text === ASK_STARTERS[1]!.text) abortMid.abort();
      },
    });
    await midPromise;
    expect(disposeCalls).toHaveLength(2);
  });

  it('reports rendered no-ops as absent options rather than unchanged thumbnails', async () => {
    const document = createBlankDocument(4000, 3000);
    const sample = pixels(40, 30, 120);
    const dispose = vi.fn();
    const onLook = vi.fn();
    await renderAskStarterThumbnailsBatchV1({
      source: { document, contentKey: 'no-change', renderer: {
        createDraftThumbnailSampler: () => ({ scale: 0.01, width: 40, height: 30, sample: () => sample, dispose }),
        getSourceRevision: () => 0, resources: { getTexture: () => ({}), getMaskGeneration: () => 0 },
      } },
      starters: ASK_STARTERS,
      signal: new AbortController().signal,
      encodePixels: () => 'encoded-original',
      onLook,
    });
    expect(onLook.mock.calls).toEqual(ASK_STARTERS.map(starter => [starter.text, null]));
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('changes content identity only when visual document content or GPU source revisions change', () => {
    const base = createRasterLayer({ id: 'layer-1', name: 'Background', width: 1200, height: 800 });
    const second = createRasterLayer({ id: 'layer-2', name: 'Detail', width: 1200, height: 800 });
    const document = createDocument({
      id: 'doc-key',
      name: 'Original Name',
      width: 1200,
      height: 800,
      layers: [base, second],
      activeLayerId: base.id,
    });
    let sourceRevision = 3;
    let maskGeneration = 0;
    const renderer = {
      getSourceRevision: (id: string) => (id === base.id ? sourceRevision : 1),
      resources: {
        getTexture: () => ({}),
        getMaskGeneration: (id: string) => (id === base.id ? maskGeneration : 0),
      },
    };

    const baselineKey = askStarterPhotoContentKey(document, renderer);

    // Non-visual store/document changes keep the exact same content key.
    const nonVisualEdited = {
      ...document,
      name: 'Renamed Photo',
      activeLayerId: second.id,
      dpi: 300,
      revision: document.revision + 5,
      guides: [{ id: 'g1', orientation: 'horizontal' as const, position: 120 }],
      layers: [
        { ...base, name: 'Renamed Base', locked: true },
        { ...second, name: 'Renamed Detail' },
      ],
    };
    expect(askStarterModelKey(nonVisualEdited)).toBe(askStarterModelKey(document));
    expect(askStarterPhotoContentKey(nonVisualEdited, renderer)).toBe(baselineKey);

    // Visual edits and GPU drawable revisions produce a new content key.
    expect(askStarterPhotoContentKey({
      ...document,
      layers: [{ ...base, opacity: 0.75 }, second],
    }, renderer)).not.toBe(baselineKey);

    expect(askStarterPhotoContentKey({
      ...document,
      layers: [{ ...base, effects: [createAdjustmentNode('exposure')] }, second],
    }, renderer)).not.toBe(baselineKey);

    sourceRevision = 4;
    expect(askStarterPhotoContentKey(document, renderer)).not.toBe(baselineKey);

    maskGeneration = 2;
    const afterSourceBump = askStarterPhotoContentKey(document, renderer);
    maskGeneration = 3;
    expect(askStarterPhotoContentKey(document, renderer)).not.toBe(afterSourceBump);
  });
});

function pixels(width: number, height: number, level: number) {
  const data = new Uint8Array(width * height * 4).fill(level);
  for (let index = 3; index < data.length; index += 4) data[index] = 255;
  return { width, height, data };
}

describe('Ask difference crops and visible-change admission', () => {
  it('finds a changed corner instead of always centring the crop', () => {
    const before = pixels(100, 80, 60);
    const after = pixels(100, 80, 60);
    for (let y = 0; y < 25; y += 1) for (let x = 75; x < 100; x += 1) {
      after.data[(y * 100 + x) * 4] = 140;
    }
    const crop = chooseAskStarterCrop(before, after)!;
    expect(crop.x + crop.width).toBe(100);
    expect(crop.y).toBe(0);
  });

  it('drops exact no-ops, invisible RGB, and differences below two display levels', () => {
    expect(chooseAskStarterCrop(pixels(40, 30, 90), pixels(40, 30, 90))).toBeNull();
    expect(chooseAskStarterCrop(pixels(40, 30, 90), pixels(40, 30, 91))).toBeNull();
    const transparent = pixels(40, 30, 90);
    const changed = pixels(40, 30, 180);
    for (let index = 3; index < transparent.data.length; index += 4) {
      transparent.data[index] = 0;
      changed.data[index] = 0;
    }
    expect(chooseAskStarterCrop(transparent, changed)).toBeNull();
    expect(chooseAskStarterCrop(pixels(40, 30, 90), pixels(40, 30, 94))).not.toBeNull();
  });

  it('centres equal-score windows', () => {
    const before = pixels(100, 80, 60);
    const after = pixels(100, 80, 90);
    const crop = chooseAskStarterCrop(before, after)!;
    expect(Math.abs(crop.x + crop.width / 2 - 50)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(crop.y + crop.height / 2 - 40)).toBeLessThanOrEqual(0.5);
  });
});


describe('photo-specific starter ranking', () => {
  const before = pixels(48, 36, 90);
  function look(text: string, group: 'fixes' | 'moods' | 'finishing', channels: readonly number[]) {
    const after = pixels(48, 36, 90);
    for (let i = 0; i < after.data.length; i += 4) {
      for (let c = 0; c < 3; c += 1) after.data[i + c] = 90 + channels[c]!;
    }
    return { text, group, ...measureAskStarterDifference(before, after) };
  }

  it('offers the strongest fix with a distinct mood and finish, excludes satisfied and lookalike choices', () => {
    const candidates = [look('weak fix', 'fixes', [5, 0, 0]), look('strong fix', 'fixes', [40, 0, 0]),
      look('same fix', 'fixes', [39, 0, 0]), look('mood', 'moods', [0, 35, 0]),
      look('finish', 'finishing', [0, 0, 20]), look('already satisfied', 'fixes', [0, 0, 0])];
    const ranked = rankAskStarterLooks(candidates).map(item => item.text);
    expect(ranked.slice(0, 3)).toEqual(['strong fix', 'mood', 'finish']);
    expect(ranked).not.toContain('same fix');
    expect(ranked).not.toContain('already satisfied');
    expect(rankAskStarterLooks([...candidates].reverse()).map(item => item.text)).toEqual(ranked);
  });

  it('lets at most one colour-removing look lead the row, and ranks it below a colour look half as strong', () => {
    const candidates = [look('Make it brighter', 'fixes', [20, 20, 20]), look('noir', 'moods', [0, 60, 60]), look('golden hour', 'moods', [30, 10, 0]),
      look('sepia', 'finishing', [50, 0, 60]), look('vignette', 'finishing', [0, 0, 8])];
    expect(rankAskStarterLooks(candidates).map(item => item.text).slice(0, 3)).toEqual(['Make it brighter', 'golden hour', 'sepia']);
  });

  it('leads with light on a dark photo and steps tints back on a product shot, and is unchanged with no measured need', () => {
    const candidates = [look('Make it brighter', 'fixes', [12, 12, 12]), look('Make it warmer', 'fixes', [20, 4, 0]),
      look('golden hour', 'moods', [30, 10, 0]), look('pastel', 'moods', [0, 36, 30]), look('vignette', 'finishing', [0, 0, 8])];
    const plain = rankAskStarterLooks(candidates).map(item => item.text);
    expect(plain[0]).toBe('Make it warmer');
    expect(rankAskStarterLooks(candidates, null).map(item => item.text)).toEqual(plain);
    expect(rankAskStarterLooks(candidates, { meanLuma: 0.5, productLike: false }).map(item => item.text)).toEqual(plain);
    expect(rankAskStarterLooks(candidates, { meanLuma: 0.1, productLike: false }).map(item => item.text)[0]).toBe('Make it brighter');
    const product = rankAskStarterLooks(candidates, { meanLuma: 0.8, productLike: true }).map(item => item.text);
    expect(plain.indexOf('pastel')).toBeLessThan(plain.indexOf('golden hour'));
    expect(product.indexOf('pastel')).toBeGreaterThan(product.indexOf('golden hour'));
  });

  it('measures mean luma over covered pixels only', () => {
    const dark = pixels(4, 4, 51);
    expect(measureAskStarterNeed(dark, false)!.meanLuma).toBeCloseTo(0.2, 3);
    for (let i = 0; i < 8 * 4; i += 4) { dark.data[i] = 255; dark.data[i + 1] = 255; dark.data[i + 2] = 255; dark.data[i + 3] = 0; }
    expect(measureAskStarterNeed(dark, true)).toEqual({ meanLuma: expect.closeTo(0.2, 3), productLike: true });
    const clear = pixels(2, 2, 0);
    for (let i = 3; i < clear.data.length; i += 4) clear.data[i] = 0;
    expect(measureAskStarterNeed(clear, false)).toBeNull();
  });

  it('breaks score ties deterministically and fills a missing family with another distinct result', () => {
    const candidates = [look('z', 'moods', [0, 30, 0]), look('a', 'moods', [30, 0, 0]), look('b', 'moods', [0, 0, 30])];
    expect(rankAskStarterLooks(candidates).map(item => item.text)).toEqual(['a', 'b', 'z']);
  });

  it('keeps spatially different edits but ignores transparent RGB and detail too fine for the tile', () => {
    const left = pixels(48, 36, 90), right = pixels(48, 36, 90), noise = pixels(48, 36, 90);
    for (let y = 0; y < 36; y += 1) for (let x = 0; x < 48; x += 1) {
      left.data[(y * 48 + x) * 4] = x < 24 ? 150 : 90;
      right.data[(y * 48 + x) * 4] = x >= 24 ? 150 : 90;
      noise.data[(y * 48 + x) * 4] = x % 2 ? 100 : 80;
    }
    const candidates = [left, right, noise].map((after, i) => ({ text: String(i), ...measureAskStarterDifference(before, after) }));
    expect(rankAskStarterLooks(candidates).map(item => item.text)).toEqual(['0', '1']);
    const transparent = pixels(48, 36, 0);
    for (let i = 3; i < transparent.data.length; i += 4) transparent.data[i] = 0;
    expect(measureAskStarterDifference(transparent, left).score).toBe(0);
  });

  it('scores background blur smoothing and admits at most one background tile into the leading three', () => {
    const texturedBefore = pixels(48, 36, 110);
    const blurredAfter = pixels(48, 36, 110);
    for (let y = 0; y < 36; y += 1) {
      for (let x = 0; x < 48; x += 1) {
        const isSubject = x >= 16 && x < 32 && y >= 8 && y < 28;
        const idx = (y * 48 + x) * 4;
        if (!isSubject) {
          const checker = (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0 ? 155 : 65;
          texturedBefore.data[idx] = checker;
          texturedBefore.data[idx + 1] = checker;
          texturedBefore.data[idx + 2] = checker;
          // Smoothed background keeps the exact cell mean (110) while dropping intra-cell contrast.
          blurredAfter.data[idx] = 110;
          blurredAfter.data[idx + 1] = 110;
          blurredAfter.data[idx + 2] = 110;
        }
      }
    }
    const blurDiff = measureAskStarterDifference(texturedBefore, blurredAfter);
    expect(blurDiff.score).toBeGreaterThan(15);

    const darkenedAfter = structuredClone(texturedBefore);
    for (let y = 0; y < 36; y += 1) {
      for (let x = 0; x < 48; x += 1) {
        const isSubject = x >= 16 && x < 32 && y >= 8 && y < 28;
        if (!isSubject) {
          const idx = (y * 48 + x) * 4;
          darkenedAfter.data[idx] = Math.max(0, texturedBefore.data[idx]! - 40);
          darkenedAfter.data[idx + 1] = Math.max(0, texturedBefore.data[idx + 1]! - 40);
          darkenedAfter.data[idx + 2] = Math.max(0, texturedBefore.data[idx + 2]! - 40);
        }
      }
    }
    const darkenDiff = measureAskStarterDifference(texturedBefore, darkenedAfter);

    const candidates = [
      look('Make it warmer', 'fixes', [22, 6, -14]),
      look('golden hour', 'moods', [28, 12, -18]),
      look('vignette', 'finishing', [0, 0, -8]),
      { text: 'Blur the background', group: 'background' as const, ...blurDiff },
      { text: 'Darken the background', group: 'background' as const, ...darkenDiff },
    ];
    const ranked = rankAskStarterLooks(candidates);
    const leadingThree = ranked.slice(0, 3);
    expect(leadingThree.filter(item => item.group === 'background')).toHaveLength(1);
    expect(leadingThree.some(item => item.text === 'Darken the background' || item.text === 'Blur the background')).toBe(true);
    // The displaced finishing leader remains available immediately after the leading three.
    expect(ranked.map(item => item.text)).toContain('vignette');
  });

  it('compiles 24 MP background starters and runs cutout preparation only after first tiles emit', async () => {
    const doc24Mp = createBlankDocument(6000, 4000);
    const compiledBlur = compileAskBackgroundStarterDocumentV1(doc24Mp, 'Blur the background');
    expect(compiledBlur).not.toBeNull();
    const maskedLayer = compiledBlur!.document.layers.find(layer => layer.id === compiledBlur!.maskLayerId);
    expect(maskedLayer?.hasMask).toBe(true);
    expect(maskedLayer?.effects[0]?.type).toBe('gaussian-blur');
    expect(maskedLayer?.effects[0]?.params.subjectSafeMask).toBe(true);

    const srcAlpha = Uint8Array.from({ length: 60 * 40 }, (_, i) => {
      const x = i % 60, y = Math.floor(i / 60);
      return x >= 20 && x < 40 && y >= 10 && y < 30 ? 255 : 0;
    });
    const resampled = resampleAskStarterBackgroundMaskV1(srcAlpha, 60, 40, 30, 20);
    expect(resampled[0]).toBe(1);
    expect(resampled[10 * 30 + 15]).toBe(0);

    let activeMask: Float32Array | null = null;
    const makeSample = (variant: typeof doc24Mp) => {
      const out = pixels(30, 20, 120);
      for (let y = 0; y < 20; y += 1) {
        for (let x = 0; x < 30; x += 1) {
          const idx = (y * 30 + x) * 4;
          const checker = (x + y) % 2 === 0 ? 150 : 90;
          out.data[idx] = checker;
          out.data[idx + 1] = 110;
          out.data[idx + 2] = 80;
          if (variant.layers.length > 1 && activeMask) {
            const cov = activeMask[y * 30 + x]!;
            const effect = variant.layers[1]?.effects[0];
            if (effect?.type === 'gaussian-blur') {
              out.data[idx] = Math.round(checker * (1 - cov) + 120 * cov);
            } else if (effect?.type === 'exposure') {
              out.data[idx] = Math.round(checker * (1 - cov) + (checker - 45) * cov);
              out.data[idx + 1] = Math.round(110 * (1 - cov) + 65 * cov);
              out.data[idx + 2] = Math.round(80 * (1 - cov) + 35 * cov);
            } else if (effect?.type === 'vibrance') {
              out.data[idx] = Math.round(checker * (1 - cov) + 115 * cov);
              out.data[idx + 1] = Math.round(110 * (1 - cov) + 115 * cov);
              out.data[idx + 2] = Math.round(80 * (1 - cov) + 115 * cov);
            }
          } else if (variant.layers[0]!.effects.length > 0) {
            out.data[idx] = Math.min(255, checker + 24);
          }
        }
      }
      return out;
    };

    const renderer: CreativePartnerStarterThumbnailRenderer = {
      createDraftThumbnailSampler: () => ({
        scale: 30 / 6000,
        width: 30,
        height: 20,
        sample: makeSample,
        setMask: (_layerId, mask) => { activeMask = mask; },
        dispose: () => { activeMask = null; },
      }),
      getSourceRevision: () => 1,
      resources: { getTexture: () => ({}), getMaskGeneration: () => 0 },
    };

    let releaseCutout!: (value: AskStarterWorkingCutoutV1 | null) => void;
    const prepareSubjectCutout = vi.fn(() => new Promise<AskStarterWorkingCutoutV1 | null>(resolve => {
      releaseCutout = resolve;
    }));
    const rankedCalls: (readonly string[])[] = [];
    const subjectStatuses: string[] = [];
    const lookMap = new Map<string, string | null>();

    const batchPromise = renderAskStarterThumbnailsBatchV1({
      source: { document: doc24Mp, renderer, contentKey: '24mp-key' },
      starters: [ASK_STARTERS[2]!],
      subjectStarters: ASK_SUBJECT_STARTERS,
      prepareSubjectCutout,
      signal: new AbortController().signal,
      encodePixels: p => `data:image/test;first=${p.data[0]};last=${p.data[p.data.length - 4]}`,
      onRanked: texts => rankedCalls.push(texts),
      onSubjectStatus: status => subjectStatuses.push(status),
      onLook: (text, url) => { lookMap.set(text, url); },
    });

    await vi.waitFor(() => expect(rankedCalls).toHaveLength(1));
    // Whole-photo tiles finish and rank before subject cutout inference settles.
    expect(rankedCalls[0]).toEqual([ASK_STARTERS[2]!.text]);
    await vi.waitFor(() => expect(prepareSubjectCutout).toHaveBeenCalledOnce());

    releaseCutout({ width: 60, height: 40, alpha: srcAlpha, backgroundFeatureless: true });
    await batchPromise;

    // Whole-photo ranking is not re-emitted when the cutout lands, so recommended tiles never reorder.
    expect(rankedCalls).toHaveLength(1);
    expect(subjectStatuses).toEqual(['ready']);
    // Featureless background skips Blur the background while filling in Darken the background.
    expect(lookMap.get('Blur the background')).toBeNull();
    expect(lookMap.get('Darken the background')).toContain('data:image/test;');

    // No-subject photo reports no-subject and emits null thumbnails without error.
    const noSubjectRanked: (readonly string[])[] = [];
    const noSubjectStatuses: string[] = [];
    const noSubjectLooks = new Map<string, string | null>();
    await renderAskStarterThumbnailsBatchV1({
      source: { document: doc24Mp, renderer, contentKey: '24mp-empty' },
      starters: [ASK_STARTERS[2]!],
      subjectStarters: ASK_SUBJECT_STARTERS,
      prepareSubjectCutout: async () => null,
      signal: new AbortController().signal,
      encodePixels: p => `data:image/test;v=${p.data[0]}`,
      onRanked: texts => noSubjectRanked.push(texts),
      onSubjectStatus: status => noSubjectStatuses.push(status),
      onLook: (text, url) => { noSubjectLooks.set(text, url); },
    });
    expect(noSubjectRanked).toEqual([[ASK_STARTERS[2]!.text]]);
    expect(noSubjectStatuses).toEqual(['no-subject']);
    for (const starter of ASK_SUBJECT_STARTERS) {
      expect(noSubjectLooks.get(starter.text)).toBeNull();
    }
  });

  it('places one distinct background tile in the leading three even when whole-photo families score higher across the full frame', () => {
    const before = pixels(48, 36, 120);
    const bgMask = new Float32Array(48 * 36);
    for (let y = 0; y < 36; y += 1) {
      for (let x = 0; x < 48; x += 1) {
        const i = y * 48 + x;
        const p = i * 4;
        const subject = x >= 14 && x < 34 && y >= 6 && y < 32;
        bgMask[i] = subject ? 0 : 1;
        const detail = (x + y) % 2 === 0 ? 150 : 70;
        before.data[p] = subject ? 180 : detail;
        before.data[p + 1] = subject ? 140 : detail + 10;
        before.data[p + 2] = subject ? 120 : detail - 10;
      }
    }

    const wholeShift = (delta: readonly [number, number, number]) => {
      const out = pixels(48, 36, 0);
      for (let p = 0; p < out.data.length; p += 4) {
        out.data[p] = Math.max(0, Math.min(255, before.data[p]! + delta[0]));
        out.data[p + 1] = Math.max(0, Math.min(255, before.data[p + 1]! + delta[1]));
        out.data[p + 2] = Math.max(0, Math.min(255, before.data[p + 2]! + delta[2]));
      }
      return out;
    };

    const bgBlurred = pixels(48, 36, 0);
    bgBlurred.data.set(before.data);
    const bgDarkened = pixels(48, 36, 0);
    bgDarkened.data.set(before.data);
    const grainAdded = pixels(48, 36, 0);
    grainAdded.data.set(before.data);
    for (let y = 0; y < 36; y += 1) {
      for (let x = 0; x < 48; x += 1) {
        const i = y * 48 + x;
        const p = i * 4;
        grainAdded.data[p] = Math.max(0, Math.min(255, before.data[p]! + ((x + y) % 2 === 0 ? 18 : -18)));
        grainAdded.data[p + 1] = Math.max(0, Math.min(255, before.data[p + 1]! + ((x + y) % 2 === 0 ? 18 : -18)));
        grainAdded.data[p + 2] = Math.max(0, Math.min(255, before.data[p + 2]! + ((x + y) % 2 === 0 ? 18 : -18)));
        if (bgMask[i] === 1) {
          bgBlurred.data[p] = 110;
          bgBlurred.data[p + 1] = 120;
          bgBlurred.data[p + 2] = 100;
          bgDarkened.data[p] = Math.max(0, before.data[p]! - 12);
          bgDarkened.data[p + 1] = Math.max(0, before.data[p + 1]! - 12);
          bgDarkened.data[p + 2] = Math.max(0, before.data[p + 2]! - 12);
        }
      }
    }

    // Variance-increasing grain gets zero spatial-smoothing credit, while genuine background blur scores cleanly.
    expect(measureAskStarterDifference(before, grainAdded).score).toBeLessThan(2);
    const blurDiff = measureAskStarterDifference(before, bgBlurred, bgMask);
    const darkenDiff = measureAskStarterDifference(before, bgDarkened, bgMask);
    expect(blurDiff.score).toBeGreaterThan(20);
    expect(darkenDiff.score).toBeGreaterThan(10);

    const ranked = rankAskStarterLooks([
      { text: 'Make it brighter', group: 'fixes' as const, ...measureAskStarterDifference(before, wholeShift([24, 24, 24])) },
      { text: 'pastel', group: 'moods' as const, ...measureAskStarterDifference(before, wholeShift([16, 8, 26])) },
      { text: 'sepia', group: 'finishing' as const, ...measureAskStarterDifference(before, wholeShift([36, 18, -28])) },
      { text: 'Blur the background', group: 'background' as const, ...blurDiff },
      { text: 'Darken the background', group: 'background' as const, ...darkenDiff },
    ]);

    expect(ranked.slice(0, 3).map(item => item.text)).toEqual([
      'Make it brighter',
      'pastel',
      'Blur the background',
    ]);
    expect(ranked.slice(3).map(item => item.text)).toEqual([
      'sepia',
      'Darken the background',
    ]);
  });
});

it('compiles every local look as one masked native stack with identical operation values', async () => {
  const { compileAskLightBackgroundGraphDocumentV1 } = await import('./askStarterThumbnails');
  const { askOnDeviceGraphV1 } = await import('@/ui/automation/agentRun/creative/partner/askOnDevice');
  const document = createBlankDocument(4000, 3000);
  for (const starter of [...ASK_STARTERS, ...ASK_MORE_MOODS]) {
    const graph = askOnDeviceGraphV1(starter.text, { documentId: document.id, width: 4000, height: 3000 }, unbalancedPhotoStats());
    if (!graph) continue;
    const global = compileAskStarterDocumentV1(document, starter.text, unbalancedPhotoStats())!;
    const masked = compileAskLightBackgroundGraphDocumentV1(document, graph);
    expect(masked, starter.text).not.toBeNull();
    const effects = masked!.document.layers.find(layer => layer.id === masked!.maskLayerId)!.effects;
    // The global compile marks its kept nodes whole-photo (selection: 'ignore'); the masked stack has its own mask.
    expect(effects.map(({ id: _id, selection: _selection, ...effect }) => effect), starter.text)
      .toEqual(global.layers.flatMap(layer => layer.effects).map(({ id: _id, selection: _selection, ...effect }) => effect));
    expect(masked!.document.layers[0]!.effects).toEqual(document.layers[0]!.effects);
  }
});

it('passes byte-identical native documents to the sampler for ordinary photos across every local look', async () => {
  const document = createBlankDocument(800, 600);
  const pixels = { width: 32, height: 24, data: new Uint8Array(32 * 24 * 4) };
  for (let i = 0; i < pixels.data.length; i += 4) pixels.data.set([40 + i % 130, 70 + i % 110, 85 + i % 90, 255], i);
  const stats = analysePhotoStatistics(pixels.data, undefined, pixels)!;
  const starters = [...ASK_STARTERS, ...ASK_MORE_MOODS];
  const expected = starters.map(starter => compileAskStarterDocumentV1(document, starter.text, stats)).filter(value => value !== null && value !== document);
  const samples: string[] = [];
  const setMask = vi.fn();
  const renderer: CreativePartnerStarterThumbnailRenderer = {
    getSourceRevision: () => 1, resources: { getTexture: () => ({}), getMaskGeneration: () => 0 },
    createDraftThumbnailSampler: () => ({ width: 32, height: 24, scale: 0.04, setMask,
      sample: value => { if (value !== document) samples.push(JSON.stringify(value)); return pixels; }, dispose: () => undefined }),
  };
  await renderAskStarterThumbnailsBatchV1({ source: { document, renderer, contentKey: askStarterPhotoContentKey(document, renderer) },
    starters, peekPhotoStatistics: () => stats, signal: new AbortController().signal, sliceSize: 100,
    encodePixels: () => 'data:image/test;', onLook: () => undefined, onRanked: () => undefined });
  expect(samples).toEqual(expected.map(value => JSON.stringify(value)));
  expect(setMask).not.toHaveBeenCalled();
});

describe('the on-device quick version shown while a connected engine works', () => {
  const quickRenderer = (sampled: string[], setMask = vi.fn()): CreativePartnerStarterThumbnailRenderer => ({
    getSourceRevision: () => 1, resources: { getTexture: () => ({}), getMaskGeneration: () => 0 },
    createDraftThumbnailSampler: (_document, longEdge) => ({ width: longEdge, height: Math.round(longEdge * 0.75), scale: longEdge / 4000, setMask,
      sample: variant => {
        sampled.push(variant.layers.flatMap(layer => layer.effects.map(effect => effect.type)).join(','));
        const width = longEdge, height = Math.round(longEdge * 0.75), data = new Uint8Array(width * height * 4);
        for (let i = 0; i < data.length; i += 4) data.set([60 + (i >> 2) % 90, 70, 90 + (i >> 4) % 60, 255], i);
        return { width, height, data };
      }, dispose: () => undefined }),
  });

  it('renders the lighting stand-in at the asked size without changing the document', async () => {
    const document = createBlankDocument(4000, 3000);
    const before = JSON.stringify(document);
    const sampled: string[] = [];
    const encoded: number[] = [];
    const url = await renderAskQuickVersionV1({ source: { document, renderer: quickRenderer(sampled), contentKey: 'k' }, text: 'Make it warmer and brighter',
      longEdge: 64, signal: new AbortController().signal, encodePixels: pixels => { encoded.push(pixels.width); return 'data:image/test;quick'; } });
    expect(url).toBe('data:image/test;quick');
    expect(encoded).toEqual([64]);
    expect(sampled.at(-1)).toMatch(/exposure|temperature/u);
    expect(JSON.stringify(document)).toBe(before);
  });

  it('masks a background stand-in with the subject cutout, and shows nothing without one', async () => {
    const document = createBlankDocument(4000, 3000);
    const setMask = vi.fn();
    const cutout: AskStarterWorkingCutoutV1 = { width: 40, height: 30, alpha: new Uint8Array(1200).fill(255), backgroundFeatureless: false };
    const url = await renderAskQuickVersionV1({ source: { document, renderer: quickRenderer([], setMask), contentKey: 'k' }, text: 'Make the background white',
      longEdge: 64, signal: new AbortController().signal, peekSubjectCutout: () => cutout, encodePixels: () => 'data:image/test;white' });
    expect(url).toBe('data:image/test;white');
    expect(setMask).toHaveBeenCalledTimes(2);
    expect(setMask.mock.calls[0]![1]).toBeInstanceOf(Float32Array);
    expect(setMask.mock.calls[1]![1]).toBeNull();
    expect(await renderAskQuickVersionV1({ source: { document, renderer: quickRenderer([]), contentKey: 'k' }, text: 'Make the background white',
      longEdge: 64, signal: new AbortController().signal, prepareSubjectCutout: async () => null, encodePixels: () => 'data:image/test;white' })).toBeNull();
  });

  it('shows nothing once the photo it was made from has changed', async () => {
    const document = createBlankDocument(4000, 3000);
    expect(await renderAskQuickVersionV1({ source: { document, renderer: quickRenderer([]), contentKey: 'k' }, text: 'Make it warmer and brighter',
      longEdge: 64, signal: new AbortController().signal, isCurrent: () => false, encodePixels: () => 'data:image/test;quick' })).toBeNull();
  });
});
