// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetCopy';
import { useAskSetController } from './useAskSetController';

const segmentation = vi.hoisted(() => ({
  face: null as FaceConfidenceGridV1 | null,
  cutout: null as null | ((source: { width: number; height: number; hint?: { point?: { x: number; y: number } | null } }) => unknown),
}));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async (source: { width: number; height: number }, _signal: unknown, _inference: unknown,
    options: { onFaceGrid?: (face: FaceConfidenceGridV1 | null) => void }) => {
    options.onFaceGrid?.(segmentation.face);
    return segmentation.cutout?.(source) ?? null;
  },
}));
const storage = vi.hoisted(() => ({ composite: null as null | ((id: string) => Uint8Array) }));
vi.mock('@/lib/library/projectDocumentAccess', () => ({ loadProjectDocuments: async () => ({
  loadProjectDocumentComposite: async (id: string) => ({
    width: 20, height: 20, data: storage.composite?.(id) ?? new Uint8Array(1600).fill(160),
  }),
  projectSnapshotStorageHeadroom: async () => Infinity,
  projectDocumentToFile: vi.fn(),
}) }));
const transport = vi.hoisted(() => ({ worker: null as unknown }));
vi.mock('@/lib/automation/generalImage/client', () => ({ createGeneralImageWorkerClient: () => transport.worker }));

const project: LibraryProject = { id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1,
  documents: Array.from({ length: 3 }, (_, i) => ({ id: `photo-${i + 1}`, title: `Photo ${i + 1}`, width: 4000, height: 3000,
    layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `tile-${i + 1}` } })) };
const FACE: FaceConfidenceGridV1 = { grid: new Float32Array(256 * 256), portraitEvidence: true,
  preprocess: { kind: 'rgba8-aspect-fit-letterbox-256-v1', sourceWidth: 20, sourceHeight: 20,
    padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 } };

beforeEach(() => {
  segmentation.face = null;
  segmentation.cutout = null;
  storage.composite = null;
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  rememberProjectPhotoSelection(project.id, []);
  let next = 0;
  vi.stubGlobal('URL', class extends URL { static createObjectURL() { next += 1; return `blob:preview-${next}`; } static revokeObjectURL() {} });
});
afterEach(() => { cleanup(); generalImageSessionSetup.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function compile(text: string, hasOpenDocument = false, availableSetCount = 3) {
  const intent = readAskSetRequest(text, { hasOpenDocument, availableSetCount });
  if (!intent) throw new Error('Expected set request');
  return intent;
}

/** A dark product on a plain light backdrop: pointing can pick it. */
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


it('NOTE: a photo the product filter skipped as a person can be included and sent to the engine', async () => {
  const analysis = await askPreparationWorkerClient.analyzeSetTile({ tileId: 'sample', width: 20, height: 20,
    rgba: productOnPlainBackdrop().rgba });
  if (!analysis) throw new Error('Expected analysis');
  vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile').mockResolvedValue({ ...analysis, plainBackdrop: false });
  segmentation.face = FACE;
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(compile('put every product on white')));
  const tile = result.current.view.tiles[0]!;
  act(() => result.current.toggleSkipTile(tile.id));
  let sent = true;
  act(() => { sent = result.current.sendTileToEngine(tile.id); });
  expect(sent).toBe(false);
});
