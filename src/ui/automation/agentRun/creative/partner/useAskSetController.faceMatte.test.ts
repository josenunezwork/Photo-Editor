// @vitest-environment jsdom
// Ask set's "Choose the Product" click releases a face only when it is print on the clicked product, by the project
// screens' rule (`clickedFaceIsProductPrint` on the selfie model's person matte).
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import { useAskSetController } from './useAskSetController';

vi.mock('@/lib/platform/fsAccess', () => ({ ensureReadPermission: async () => true }));

vi.mock('@/lib/image/pngDecoder', () => ({
  canDecodePngWithoutColorConversion: () => true,
  decodePngPixels: async (bytes: Uint8Array) => ({ width: 20, height: 20, data: bytes.length === 1600 ? bytes : new Uint8Array(1600).fill(160) }),
}));

vi.mock('@/lib/library/libraryDb', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return {
    ...real,
    refsWithLibraryThumbnailDataUrls: async <T extends LibraryDocumentRef>(refs: readonly T[]): Promise<readonly T[]> =>
      refs.map(ref => ({ ...ref, thumbnail: null })),
  };
});

/** The real check, counted: it must run only on clicked cuts with a face. */
const printCheck = vi.hoisted(() => ({ calls: 0 }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodReviewResolve', async importOriginal => {
  const real = await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodReviewResolve')>();
  return {
    ...real,
    clickedFaceIsProductPrint: (...args: Parameters<typeof real.clickedFaceIsProductPrint>) => {
      printCheck.calls += 1;
      return real.clickedFaceIsProductPrint(...args);
    },
  };
});

type CutOptions = {
  onFaceGrid?: (face: FaceConfidenceGridV1 | null) => void;
  onPersonMatte?: (matte: Uint8Array | null) => void;
};
const segmentation = vi.hoisted(() => ({
  face: null as FaceConfidenceGridV1 | null,
  /** The selfie matte the cut reports when asked; undefined means it never reports one. */
  matte: undefined as Uint8Array | null | undefined,
  cutout: null as null | (() => unknown),
  /** One entry per cut: whether it asked for the person matte. */
  asks: [] as boolean[],
}));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async (_source: unknown, _signal: unknown, _inference: unknown, options: CutOptions) => {
    segmentation.asks.push(Boolean(options.onPersonMatte));
    options.onFaceGrid?.(segmentation.face);
    if (segmentation.matte !== undefined) options.onPersonMatte?.(segmentation.matte?.slice() ?? null);
    return segmentation.cutout?.() ?? null;
  },
}));

const storage = vi.hoisted(() => ({ composite: null as null | (() => Uint8Array) }));
vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async () => ({ width: 20, height: 20, data: storage.composite ? storage.composite() : new Uint8Array(1600).fill(160) }),
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));

const makeProject = (count: number): LibraryProject => ({
  id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1,
  documents: Array.from({ length: count }, (_, i) => ({
    id: `photo-${i + 1}`, title: `Photo ${i + 1}`, width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${i + 1}` },
  })),
});

beforeEach(() => {
  segmentation.face = null;
  segmentation.matte = undefined;
  segmentation.cutout = null;
  segmentation.asks = [];
  storage.composite = null;
  printCheck.calls = 0;
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [makeProject(1)], hubProjectId: 'project' });
  rememberProjectPhotoSelection('project', []);
  let next = 0;
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { next += 1; return `blob:preview-${next}`; }
    static revokeObjectURL() {}
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const request = (words: string, count: number) => readAskSetRequest(words, { hasOpenDocument: false, availableSetCount: count })!;
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });

/** A dark 8 × 10 product on a light plain backdrop, 20 × 20, with its own outline as the cut-out. */
function productOnPlainBackdrop() {
  const rgba = new Uint8Array(20 * 20 * 4);
  const alpha = new Uint8Array(20 * 20);
  for (let y = 0; y < 20; y += 1) {
    for (let x = 0; x < 20; x += 1) {
      const i = y * 20 + x;
      const inside = x >= 6 && x < 14 && y >= 5 && y < 15;
      alpha[i] = inside ? 255 : 0;
      rgba.set(inside ? [48, 40, 32, 255] : [236, 236, 238, 255], i * 4);
    }
  }
  return { rgba, alpha };
}

/** A weak face (no portrait evidence) whose confident cells cover the normalised box, here inside the product. */
function weakFaceAt(x0: number, y0: number, x1: number, y1: number): FaceConfidenceGridV1 {
  const grid = new Float32Array(256 * 256);
  for (let gy = 0; gy < 256; gy += 1) {
    for (let gx = 0; gx < 256; gx += 1) {
      const x = (gx + 0.5) / 256, y = (gy + 0.5) / 256;
      if (x >= x0 && x < x1 && y >= y0 && y < y1) grid[gy * 256 + gx] = 1;
    }
  }
  return { grid, portraitEvidence: false, preprocess: { kind: 'rgba8-aspect-fit-letterbox-256-v1', sourceWidth: 20, sourceHeight: 20,
    padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 } };
}
const PRINTED_FACE = weakFaceAt(0.4, 0.4, 0.6, 0.6);

/** Drafts one product photo with a face, which asks the person to choose the product, then clicks the product. */
async function clickFlaggedProduct(matte: Uint8Array | null | undefined) {
  const { rgba, alpha } = productOnPlainBackdrop();
  storage.composite = () => rgba.slice();
  segmentation.face = PRINTED_FACE;
  segmentation.cutout = () => ({ alpha: alpha.slice(), seedAlpha: alpha.slice(), method: 'contrast' as const });
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(request('put every product on white', 1)));
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'ready', subjectReview: 'choose-product', hasFace: true });
  const before = hook.result.current.view.tiles[0]!;
  segmentation.matte = matte;
  await act(() => hook.result.current.fixTileAtPoint('photo-1', { x: 0.5, y: 0.5 }));
  return { hook, alpha, before };
}

it('releases a printed face on the clicked product when the selfie matte calls it background (as main)', async () => {
  const { hook } = await clickFlaggedProduct(new Uint8Array(400));
  expect(segmentation.asks.at(-1)).toBe(true);
  expect(printCheck.calls).toBe(1);
  expect(hook.result.current.view.tiles[0]).toMatchObject({ productChosen: true, hasFace: false, subjectReview: null, matteConfidence: 'high' });
});

it('keeps a real person flagged when the selfie matte covers the clicked area', async () => {
  const { alpha } = productOnPlainBackdrop();
  const { hook, before } = await clickFlaggedProduct(alpha.slice());
  expect(printCheck.calls).toBe(1);
  const tile = hook.result.current.view.tiles[0]!;
  expect(tile).toMatchObject({ productChosen: false, hasFace: true, subjectReview: 'choose-product', afterUrl: before.afterUrl });
  expect(tile.note).not.toBe(before.note);
});

it('keeps the face flagged when the cut reports no person matte', async () => {
  const { hook, before } = await clickFlaggedProduct(null);
  expect(segmentation.asks.at(-1)).toBe(true);
  expect(hook.result.current.view.tiles[0]).toMatchObject({ productChosen: false, hasFace: true, subjectReview: 'choose-product', afterUrl: before.afterUrl });
});

it('a Retry after a passed check cuts with the same seed and face flag as the fix, without asking for a matte', async () => {
  const analyze = vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile');
  const { hook } = await clickFlaggedProduct(new Uint8Array(400));
  expect(hook.result.current.view.tiles[0]).toMatchObject({ productChosen: true, hasFace: false });
  const fixCall = analyze.mock.calls.at(-1)![0];

  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  let failRender = true;
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) =>
    failRender ? null : realRender(payload, signal));
  await act(async () => { await hook.result.current.handleFollowUp('make #1 sharper', () => () => undefined); });
  await settle();
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'error', prepRetry: true });
  failRender = false;
  const asksBefore = segmentation.asks.length;
  const checksBefore = printCheck.calls;
  const analyzedBefore = analyze.mock.calls.length;
  act(() => { expect(hook.result.current.retryTile('photo-1')).toBe(true); });
  await waitFor(() => expect(hook.result.current.view.tiles[0]!.status).toBe('ready'));
  expect(segmentation.asks.slice(asksBefore)).toEqual([false]);
  expect(printCheck.calls).toBe(checksBefore);
  const retryCalls = analyze.mock.calls.slice(analyzedBefore).map(call => call[0]);
  expect(retryCalls.length).toBeGreaterThan(0);
  for (const call of retryCalls) {
    expect(call.hasFace).toBe(fixCall.hasFace);
    expect(call.cutoutAlpha).toEqual(fixCall.cutoutAlpha);
  }
  expect(fixCall.hasFace).toBe(false);
  expect(hook.result.current.view.tiles[0]).toMatchObject({ productChosen: true, hasFace: false, subjectReview: null, matteConfidence: 'high' });
});

it('a click on a photo with no face never asks for a matte nor runs the check (counter)', async () => {
  const { rgba, alpha } = productOnPlainBackdrop();
  storage.composite = () => rgba.slice();
  segmentation.cutout = () => ({ alpha: alpha.slice(), seedAlpha: alpha.slice(), method: 'contrast' as const });
  segmentation.matte = new Uint8Array(400);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(request('put every product on white', 1)));
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'ready', hasFace: false });
  await act(() => hook.result.current.fixTileAtPoint('photo-1', { x: 0.5, y: 0.5 }));
  expect(segmentation.asks).toEqual([false, false]);
  expect(printCheck.calls).toBe(0);
  expect(hook.result.current.view.tiles[0]).toMatchObject({ productChosen: true, hasFace: false, subjectReview: null });
});
