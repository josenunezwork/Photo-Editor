import { useMemo } from 'react';

import type {
  AutomationCriticEvidenceIdentityV1,
  AutomationCriticEvidencePortV1,
  AutomationCriticEvidenceResultV1,
  AutomationCriticEvidenceTokenV1,
  AutomationActionsAdapter,
  AutomationRuntime,
} from '@/lib/automation/recipe/runtime';
import { AUTOMATION_PHOTO_ACTIONS } from '@/lib/automation/recipe/recipeTypes';
import type {
  AgentImageInspectionMetric,
  AgentImageInspectionV1,
} from '@/lib/automation/agent/agentImageInspection';
import type { AutomationExecutionAuthority } from '@/lib/automation/agent/canvasPort';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { Document } from '@/model/Document';
import {
  useCanvasActions,
  type AutomationDocumentMutationAuthority,
  type CanvasActions,
  type PrivateCheckpointBaselineHandleV1,
} from '@/ui/canvas/CanvasActionsContext';

/**
 * The sampler version this port stamps on its own baselines. It is compared
 * only against itself — capture and diff both carry it — so its only job is to
 * be a stable, non-empty token that no other baseline store shares.
 */
const CRITIC_EVIDENCE_SAMPLER_VERSION_V1 = 'automation-critic-evidence-v1';

const OPTIONAL_AUTOMATION_ACTION_KEYS = [
  'adaptiveEqualize', 'anisotropicSmooth', 'cannyEdges', 'contentAwareFill',
  'crosshatchImage', 'dehazeImage', 'ditherImage', 'denoiseImage',
  'equalizeImage', 'extractImagePalette', 'halftoneImage', 'inkSketch',
  'lowPolyImage', 'matchColorToBelow', 'medianDenoise', 'generateNormalMap',
  'oilPaintImage', 'pixelArtImage', 'pixelSortImage', 'quantizeColors',
  'retinexImage', 'stippleImage', 'surfaceBlur', 'superpixelMosaic', 'tvDenoise',
  'openImageFile', 'showToast', 'withRevertedDocumentState',
  'withTransientImageDocument', 'withTransientLibrarySnapshotDocument',
  'snapshotComposite', 'isolateSubject',
] as const satisfies readonly (keyof AutomationActionsAdapter)[];

const REQUIRED_AUTOMATION_ACTION_KEYS = [
  'exportComposite', 'fitToWindow', 'resizeCanvas',
] as const satisfies readonly (keyof AutomationActionsAdapter)[];

const _AUTOMATION_ACTION_KEYS = [
  ...REQUIRED_AUTOMATION_ACTION_KEYS,
  ...OPTIONAL_AUTOMATION_ACTION_KEYS,
  'criticEvidence',
] as const satisfies readonly (keyof AutomationActionsAdapter)[];

type AutomationActionKey = (typeof _AUTOMATION_ACTION_KEYS)[number];
type AdapterKeySetIsExact = Exclude<keyof AutomationActionsAdapter, AutomationActionKey> extends never
  ? Exclude<AutomationActionKey, keyof AutomationActionsAdapter> extends never ? true : false
  : false;
const _adapterKeySetIsExact: AdapterKeySetIsExact = true;

if (AUTOMATION_PHOTO_ACTIONS.map((action) => action.method).join(',')
  !== OPTIONAL_AUTOMATION_ACTION_KEYS.slice(0, AUTOMATION_PHOTO_ACTIONS.length).join(',')) {
  throw new Error('Automation action adapter must track the closed photo-action manifest.');
}

function createLiveForwarder(
  source: CanvasActions,
  key: Exclude<AutomationActionKey, 'criticEvidence'>,
): (...args: unknown[]) => unknown {
  return (...args: unknown[]) => {
    const current = Reflect.get(source, key, source);
    if (typeof current !== 'function') {
      throw new TypeError(`Automation action ${key} is unavailable.`);
    }
    return Reflect.apply(current, source, args);
  };
}

/**
 * A closed, live-read projection of the Canvas authority. Properties name the
 * stable recipe schema; reading an optional property's value names its current
 * availability. Each call looks up the latest Canvas command again.
 */
export function createAutomationActionsAdapter(source: CanvasActions): AutomationActionsAdapter {
  const adapter = Object.create(null) as Record<string, unknown>;
  for (const key of REQUIRED_AUTOMATION_ACTION_KEYS) {
    Object.defineProperty(adapter, key, {
      configurable: false,
      enumerable: true,
      value: createLiveForwarder(source, key),
      writable: false,
    });
  }
  for (const key of OPTIONAL_AUTOMATION_ACTION_KEYS) {
    const wrapper = createLiveForwarder(source, key);
    Object.defineProperty(adapter, key, {
      configurable: false,
      enumerable: true,
      get: () => typeof Reflect.get(source, key, source) === 'function' ? wrapper : undefined,
    });
  }
  Object.defineProperty(adapter, 'criticEvidence', {
    configurable: false,
    enumerable: true,
    value: createCriticEvidencePort(source),
    writable: false,
  });
  return Object.freeze(adapter) as unknown as AutomationActionsAdapter;
}

function documentMutationOptions(authority?: AutomationDocumentMutationAuthority) {
  if (!authority) return undefined;
  authority.assertActive();
  return { isolationToken: authority.isolationToken };
}

/**
 * Each target owns its before-state, keyed to the document, revision and
 * transient lease. The private baseline can be consumed only once. When the
 * capture or diff is unavailable, the pair still carries any measured
 * before/after values and the perceptual critics report no measurement.
 */
export function createCriticEvidencePort(
  actions: CanvasActions,
): AutomationCriticEvidencePortV1 {
  const baselines = new WeakMap<AutomationCriticEvidenceTokenV1, {
    readonly before: AgentImageInspectionV1;
    readonly documentId: string;
    readonly leaseId: string;
    readonly checkpoint: PrivateCheckpointBaselineHandleV1 | null;
  }>();
  const inspect = async (
    input: AutomationCriticEvidenceIdentityV1,
  ): Promise<AgentImageInspectionV1 | null> => {
    const document = useEditorStore.getState().document;
    if (!document || document.id !== input.documentId || document.revision !== input.documentRevision) return null;
    return actions.inspectImage({
      documentId: input.documentId,
      expectedDocument: document,
      expectedRevision: input.documentRevision,
      metrics: input.metrics as readonly AgentImageInspectionMetric[],
      scope: 'document',
    });
  };
  /**
   * The checkpoint request for one identity. `previewDigest` reuses the
   * inspection's own 64-hex digest — the store's validator requires that shape
   * precisely so a baseline cannot carry a name, a path, or a label — and the
   * sampler version is a fixed local literal, compared only against itself.
   */
  const checkpointRequest = (
    input: AutomationCriticEvidenceIdentityV1,
    document: Document,
    previewDigest: string,
  ) => ({
    documentId: input.documentId,
    expectedDocument: document,
    expectedRevision: input.documentRevision,
    mode: 'capture' as const,
    previewDigest,
    samplerVersion: CRITIC_EVIDENCE_SAMPLER_VERSION_V1,
    scope: 'document' as const,
  });
  return {
    async begin(input) {
      try {
        const before = await inspect(input);
        if (!before) return null;
        const document = useEditorStore.getState().document;
        // A missing capability degrades only the two perceptual critics; the
        // before/after pair, and therefore the job, is unaffected.
        const checkpoint = document && document.id === input.documentId
          ? await actions.capturePrivateCheckpointBaseline(
            checkpointRequest(input, document, before.digest),
          )
          : null;
        // A branded empty object: unforgeable from a stored record, and
        // meaningless outside this WeakMap.
        const token = {} as AutomationCriticEvidenceTokenV1;
        baselines.set(token, { before, checkpoint, documentId: input.documentId, leaseId: input.leaseId });
        return token;
      } catch {
        return null;
      }
    },
    async finish(token, input): Promise<AutomationCriticEvidenceResultV1 | null> {
      const baseline = baselines.get(token);
      baselines.delete(token);
      if (!baseline) return null;
      if (baseline.documentId !== input.documentId || baseline.leaseId !== input.leaseId) {
        // An identity mismatch must not leave a live capability behind.
        if (baseline.checkpoint) actions.releasePrivateCheckpointBaseline(baseline.checkpoint);
        return null;
      }
      try {
        const after = await inspect(input);
        if (!after) {
          if (baseline.checkpoint) actions.releasePrivateCheckpointBaseline(baseline.checkpoint);
          return null;
        }
        const document = useEditorStore.getState().document;
        const diff = baseline.checkpoint && document && document.id === input.documentId
          ? await actions.diffPrivateCheckpoint(baseline.checkpoint, {
            ...checkpointRequest(input, document, after.digest),
            mode: 'diff' as const,
          })
          : null;
        return { after, before: baseline.before, diff };
      } catch {
        if (baseline.checkpoint) actions.releasePrivateCheckpointBaseline(baseline.checkpoint);
        return null;
      }
    },
    revoke(token) {
      const baseline = baselines.get(token);
      baselines.delete(token);
      if (baseline?.checkpoint) actions.releasePrivateCheckpointBaseline(baseline.checkpoint);
    },
  };
}

/**
 * Connects automation recipes to the current editor without capturing document
 * metadata in a render. The name and presence checks intentionally read the
 * store when a recipe runs, so a memoized runtime always sees the active tab.
 *
 * The dependency list below is this memo's own closure and nothing else's. No
 * consumer may lean on it to re-run: `AutomationBridge` declares every value it
 * captures for exactly that reason, so editing this list cannot freeze the
 * bridge on a stale `actions === null`.
 */
export function useAutomationRuntime(): AutomationRuntime {
  const actions = useCanvasActions();
  const applyLookPreset = useEditorStore((state) => state.applyPreset);
  const applyCapturedLookPreset = useEditorStore((state) => state.applyPresetDefinition);
  const applyLayerStylePreset = useEditorStore((state) => state.applyLayerStylePreset);
  const applyTextStylePreset = useEditorStore((state) => state.applyTextStylePreset);
  const addTextLayer = useEditorStore((state) => state.addTextLayer);
  const setForegroundColor = useEditorStore((state) => state.setForegroundColor);
  const setBackgroundColor = useEditorStore((state) => state.setBackgroundColor);

  return useMemo<AutomationRuntime>(() => ({
    actions: actions === null ? null : createAutomationActionsAdapter(actions),
    retainProjectResult: async (projectId, ref, lease, guard) => {
      if (!actions) throw new Error('Canvas actions are not ready.');
      const { retainProjectBatchResult } = await import('@/ui/projects/retainProjectBatchResult');
      return retainProjectBatchResult(actions, projectId, ref, lease, guard);
    },
    editor: {
      addTextLayer: (request, authority) => addTextLayer(request, documentMutationOptions(authority)),
      applyLayerStylePreset: (presetId, authority, scale) => applyLayerStylePreset(presetId, documentMutationOptions(authority), scale),
      applyLookPreset: (presetId, authority) => applyLookPreset(presetId, documentMutationOptions(authority)),
      applyCapturedLookPreset: (preset, authority) => applyCapturedLookPreset(preset, documentMutationOptions(authority)),
      applyTextStylePreset: async (presetId, authority) => {
        // Read when the step runs, so a style that picks its ink from the photo sees the one the recipe is on. Loaded
        // here and not above: this hook loads at the start, and the words-in-shape code must not come with it.
        const { document } = useEditorStore.getState();
        const { photoUnderWords } = await import('@/state/photoUnderWords');
        if (useEditorStore.getState().document !== document) throw new Error('The photo changed before the text style was applied.');
        applyTextStylePreset(presetId, documentMutationOptions(authority),
          document ? photoUnderWords(document, document.activeLayerId, actions?.smallPhotoSource?.()) : undefined);
      },
      getDocumentWitness: () => {
        const document = useEditorStore.getState().document;
        return document ? { documentId: document.id, revision: document.revision } : null;
      },
      getDocumentName: () => useEditorStore.getState().document?.name ?? null,
      getDocumentSize: () => {
        const document = useEditorStore.getState().document;
        return document ? { width: document.width, height: document.height } : null;
      },
      hasDocument: () => useEditorStore.getState().document !== null,
      measureAdaptiveTarget: () => {
        const document = useEditorStore.getState().document;
        const layer = activeLayerOf(document);
        if (!layer) return null;
        return { 'opacity-basis-points': Math.round(layer.opacity * 10_000), 'visibility-basis-points': layer.visible ? 10_000 : 0 };
      },
      applyAdaptiveDecision: async (decision, authority, executionAuthority?: AutomationExecutionAuthority) => {
        authority?.assertActive();
        // Hoisted so the exact-store command graph stays on the reviewed
        // first-use side instead of being dragged into a precached chunk by
        // this hook's static import. It is awaited before the `before`
        // snapshot is taken, so the optimistic-concurrency window the
        // `expectedDocument` guard closes is not widened by the fetch.
        const { executeExactAgentDocumentCommand } = await import('@/lib/automation/agent/execution/agentExactStoreCommand');
        const before = useEditorStore.getState().document;
        const layer = activeLayerOf(before);
        if (!before || !layer || layer.locked) return false;
        const exact = await executeExactAgentDocumentCommand<{ readonly revisionBefore: number; readonly revisionAfter: number }, 'invalid-decision' | 'no-op'>({
          expectedDocument: before,
          label: 'Apply Adaptive Batch Treatment',
          assertActive: authority?.assertActive,
          isolationToken: authority?.isolationToken,
          executionAuthority,
          rejectionCodes: ['invalid-decision', 'no-op'] as const,
          build: (current) => {
          const target = activeLayerOf(current);
          if (!target || target.id !== layer.id || target.locked) return { ok: false, code: 'invalid-decision' };
          let layers = current.layers;
          for (const entry of decision) {
          if (entry.operation === 'set-layer-opacity') {
            const value = entry.params.opacityBps;
            if (!Number.isInteger(value) || value < 0 || value > 10_000) return { ok: false, code: 'invalid-decision' };
            layers = layers.map((candidate) => candidate.id === layer.id ? { ...candidate, opacity: value / 10_000 } : candidate);
          } else if (entry.operation === 'set-layer-visibility') {
            const value = entry.params.visibleBps;
            if (value !== 0 && value !== 10_000) return { ok: false, code: 'invalid-decision' };
            layers = layers.map((candidate) => candidate.id === layer.id ? { ...candidate, visible: value === 10_000 } : candidate);
          } else {
            const index = entry.params.effectIndex; const enabled = entry.params.enabledBps;
            if (!Number.isInteger(index) || index < 0 || index >= target.effects.length || (enabled !== 0 && enabled !== 10_000)) return { ok: false, code: 'invalid-decision' };
            layers = layers.map((candidate) => candidate.id === layer.id ? { ...candidate, effects: candidate.effects.map((effect, effectIndex) => effectIndex === index ? { ...effect, enabled: enabled === 10_000 } : effect) } : candidate);
          }
        }
        const after = { ...current, layers };
        // A successful adaptive receipt is a genuine semantic mutation. A
        // no-op is not an applied treatment and must never earn an N→N+1
        // witness or proceed to export.
        if (after === current || JSON.stringify(after.layers) === JSON.stringify(current.layers)) return { ok: false, code: 'no-op' };
        return { ok: true, after, receipt: { revisionBefore: current.revision, revisionAfter: current.revision + 1 } };
          },
        });
        return exact.code === 'committed';
      },
      setBackgroundColor,
      setForegroundColor,
    },
  }), [
    actions,
    addTextLayer,
    applyLayerStylePreset,
    applyLookPreset,
    applyCapturedLookPreset,
    applyTextStylePreset,
    setBackgroundColor,
    setForegroundColor,
  ]);
}
