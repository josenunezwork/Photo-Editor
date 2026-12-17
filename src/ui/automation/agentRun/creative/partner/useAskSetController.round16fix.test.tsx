// @vitest-environment jsdom
// Round 16 (orchestrator ruling 3 on post-check r16 finding 1): the point fix and a Retry of the point-fixed photo
// plan tone from the same sample, the stored one with its product group, so Retry reproduces the fix exactly, and
// the fix gets the product-group match its never-failed siblings got.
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
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import { useAskSetController } from './useAskSetController';

vi.mock('@/lib/platform/fsAccess', () => ({
  ensureReadPermission: async () => true,
}));

vi.mock('@/lib/image/pngDecoder', () => ({
  canDecodePngWithoutColorConversion: () => true,
  decodePngPixels: async (bytes: Uint8Array) => ({
    width: 20,
    height: 20,
    data: bytes.length === 1600 ? bytes : new Uint8Array(1600).fill(160),
  }),
}));

vi.mock('@/lib/library/libraryDb', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return {
    ...real,
    refsWithLibraryThumbnailDataUrls: async <T extends LibraryDocumentRef>(refs: readonly T[]): Promise<readonly T[]> =>
      refs.map(ref => ({ ...ref, thumbnail: null })),
  };
});

const segmentation = vi.hoisted(() => ({
  face: null as FaceConfidenceGridV1 | null,
  cutout: null as null | (() => unknown),
}));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async (
    _source: unknown,
    _signal: unknown,
    _inference: unknown,
    options: { onFaceGrid?: (face: FaceConfidenceGridV1 | null) => void },
  ) => {
    options.onFaceGrid?.(segmentation.face);
    return segmentation.cutout?.() ?? null;
  },
}));

const storage = vi.hoisted(() => ({
  composite: null as null | ((id: string, call: number) => Uint8Array | Promise<Uint8Array>),
  calls: new Map<string, number>(),
}));
vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async (id: string) => {
      const call = (storage.calls.get(id) ?? 0) + 1;
      storage.calls.set(id, call);
      return {
        width: 20,
        height: 20,
        data: storage.composite ? await storage.composite(id, call) : new Uint8Array(1600).fill(160),
      };
    },
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));

const makeProject = (count: number, titles?: readonly string[]): LibraryProject => ({
  id: 'project',
  name: 'Photos',
  createdAt: 1,
  updatedAt: 1,
  documents: Array.from({ length: count }, (_, i) => ({
    id: `photo-${i + 1}`,
    title: titles?.[i] ?? `Photo ${i + 1}`,
    width: 4000,
    height: 3000,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${i + 1}` },
  })),
});

beforeEach(() => {
  segmentation.face = null;
  segmentation.cutout = null;
  storage.composite = null;
  storage.calls.clear();
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [makeProject(2)], hubProjectId: 'project' });
  rememberProjectPhotoSelection('project', []);
  let next = 0;
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL() {
        next += 1;
        return `blob:preview-${next}`;
      }
      static revokeObjectURL() {}
    },
  );
});

afterEach(() => {
  generalImageSessionSetup.clear();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const request = (words: string, count: number) => readAskSetRequest(words, { hasOpenDocument: false, availableSetCount: count })!;
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });

const FACE: FaceConfidenceGridV1 = {
  grid: Float32Array.from({ length: 256 * 256 }, (_, i) => {
    // A face printed in the middle of the product: a weak face the selfie model calls background (no person).
    const x = (i % 256 + 0.5) / 256, y = (Math.floor(i / 256) + 0.5) / 256;
    return x >= 0.4 && x < 0.6 && y >= 0.4 && y < 0.6 ? 1 : 0;
  }),
  portraitEvidence: false,
  preprocess: {
    kind: 'rgba8-aspect-fit-letterbox-256-v1',
    sourceWidth: 20,
    sourceHeight: 20,
    padLeft: 0,
    padTop: 0,
    resizedWidth: 256,
    resizedHeight: 256,
  },
};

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

async function send(hook: ReturnType<typeof renderHook<ReturnType<typeof useAskSetController>, unknown>>, text: string) {
  const sent: string[] = [];
  await act(async () => {
    await hook.result.current.handleFollowUp(text, () => (reply: string) => {
      sent.push(reply);
    });
  });
  await settle();
  return sent;
}

function productOf(value: number, cut = false) {
  const rgba = new Uint8Array(20 * 20 * 4);
  for (let y = 0; y < 20; y += 1) for (let x = 0; x < 20; x += 1) {
    const i = y * 20 + x;
    const inside = x >= 6 && x < 14 && y >= 5 && y < 15;
    rgba.set(inside ? [value, value - 8, value - 16, 255] : [236, 236, 238, cut ? 0 : 255], i * 4);
  }
  return rgba;
}

async function productInteriorBalance(png: Uint8Array) {
  const { decodePngPixels } = await vi.importActual<typeof import('@/lib/image/pngDecoder')>('@/lib/image/pngDecoder');
  const { width, data } = await decodePngPixels(png);
  let red = 0, blue = 0;
  for (let y = 6; y < 14; y += 1) for (let x = 7; x < 13; x += 1) {
    red += data[(y * width + x) * 4]!;
    blue += data[(y * width + x) * 4 + 2]!;
  }
  return (red - blue) / (red + blue);
}

it('r16 point fix: a Retry of a point-fixed photo reproduces the fix\'s tone; both match the product group', async () => {
  const { alpha } = productOnPlainBackdrop();
  useLibraryStore.setState({ projects: [makeProject(3, ['mug_1', 'mug_2', 'mug_3'])], hubProjectId: 'project' });
  const levels: Record<string, number> = { 'tile-1': 60, 'tile-2': 120, 'tile-3': 170 };
  storage.composite = id => productOf(levels[id]!, id !== 'tile-1');
  // A face is found only on photo 1: it asks the person to choose the product.
  vi.spyOn(await import('@/ui/projects/marketplace-batch-lazy/subjectCutout'), 'computeSubjectCutout').mockImplementation(
    async (source: { documentId?: string }, _s: unknown, _i: unknown, options?: { onFaceGrid?: (f: FaceConfidenceGridV1 | null) => void; onPersonMatte?: (m: Uint8Array | null) => void }) => {
      options?.onFaceGrid?.(source.documentId === 'photo-1' ? FACE : null);
      // The selfie model's person matte, when asked: all background (the face is print on the clicked product).
      options?.onPersonMatte?.(new Uint8Array(20 * 20));
      return { alpha: alpha.slice(), seedAlpha: alpha.slice(), method: 'contrast' } as never;
    });
  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  const renderedPngs: Uint8Array[] = [];
  let failRender = false;
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
    const out = failRender ? null : await realRender(payload, signal);
    if (out) renderedPngs.push(out.afterPng);
    return out;
  });
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(request('put them on white and match the tones', 3)));
  expect(hook.result.current.view.tiles.map(tile => tile.toneOutcome?.matchedGroup ?? null)).toEqual([null, 'sku:mug', 'sku:mug']);
  expect(hook.result.current.view.tiles[0]!.subjectReview).toBe('choose-product');

  await act(() => hook.result.current.fixTileAtPoint('photo-1', { x: 0.5, y: 0.5 }));
  const fixed = hook.result.current.view.tiles[0]!;
  expect(fixed.productChosen).toBe(true);
  expect(fixed.toneOutcome).toMatchObject({ matched: true, matchedGroup: 'sku:mug' });
  const fixedPng = renderedPngs.at(-1)!;

  failRender = true;
  await send(hook, 'make #1 sharper');
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'error', prepRetry: true });
  failRender = false;
  act(() => { expect(hook.result.current.retryTile('photo-1')).toBe(true); });
  await waitFor(() => expect(hook.result.current.view.tiles[0]!.status).toBe('ready'));
  const retried = hook.result.current.view.tiles[0]!;
  expect(retried.productChosen).toBe(true);
  expect(retried.toneOutcome).toEqual(fixed.toneOutcome);
  // The scores are read from the rendered draft, which also carries the '#1 sharper' words: equal to rounding.
  expect(retried.brightnessScore).toBeCloseTo(fixed.brightnessScore!, 9);
  // Sharpening may move only the product's 1 px edge (kept mid-tone, so the photo-wide warmth score counts it): balance is read inside it.
  const retriedPng = renderedPngs.at(-1)!;
  expect(retriedPng).not.toEqual(fixedPng);
  const fixedBalance = await productInteriorBalance(fixedPng);
  expect(fixedBalance).toBeGreaterThan(0.05);
  expect(await productInteriorBalance(retriedPng)).toBeCloseTo(fixedBalance, 9);
});
