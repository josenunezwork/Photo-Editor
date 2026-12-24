import { keepAdjustmentAreas } from '@/model/AdjustmentArea';
import { Compositor } from '@/engine/Compositor';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { LibraryProject } from '@/lib/library/types';
import { loadProjectStrict } from '@/lib/library/libraryDb';
import { loadProjectDocumentComposite, loadProjectDocumentSnapshotHeader, loadProjectDocumentSnapshotResource, type ProjectDocumentSnapshotHeader } from '@/lib/library/projectDocuments';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256Bytes, digestCanonicalJson } from '@/lib/automation/core/digest';
import { proveProjectSeriesOutputV1 } from '@/lib/automation/agent/project/projectSeriesMeasurements';
import { buildCreativeSeriesDocumentV1 } from '@/lib/automation/agent/creative/candidateDerivationSeriesV1';
import type { CreativeDocumentBuildResultV1, CreativeSeriesDocumentInputV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { createCreativeSeriesArtifactRegistryV1, type CreativeSeriesArtifactRegistryV1, type CreativeSeriesRenderPortV1, type CreativeSeriesRenderRequestV1, type CreativeSeriesRenderResultV1 } from '@/lib/automation/project/jobs/creativeSeriesJobPort';
import { isCreativeSeriesOwnedTransientV1, registerCreativeSeriesExecutionV1, type CreativeSeriesSourceBindingV1 } from '@/automationRuntime/agentProjectLookRolloutController';
import { projectSeriesRehearsalSampleV1 } from './projectSeriesRehearsalAdapter';
import { projectSyncAuthorityProjection, useLibraryStore } from '@/state/libraryStore';

interface SeriesPixels { readonly width: number; readonly height: number; readonly data: Uint8Array }
interface SeriesCompositor {
  install(layer: Layer, source: SeriesPixels): boolean;
  read(document: Document): SeriesPixels;
  release(layerId: string): void;
  lost(): boolean;
  dispose(): void;
}
export interface CreativeSeriesRenderHostDepsV1 {
  readonly readProject: (projectId: string) => Promise<LibraryProject | null>;
  readonly readHeader: (tileId: string) => Promise<ProjectDocumentSnapshotHeader | null>;
  readonly readComposite: (tileId: string) => Promise<SeriesPixels | null>;
  readonly readResource: (tileId: string, resourceId: string) => Promise<SeriesPixels | null>;
  readonly build: (input: CreativeSeriesDocumentInputV1) => CreativeDocumentBuildResultV1;
  readonly createCompositor: () => SeriesCompositor;
  readonly createUrl: (png: Uint8Array) => string;
  readonly revokeUrl: (url: string) => void;
}
const BUDGET = { maxDepth: 8, maxNodes: 256, maxStringCodeUnits: 8_192, maxUtf8Bytes: 16_384 } as const;
const MAX_PIXELS = 3_000_000;
const defaults: CreativeSeriesRenderHostDepsV1 = {
  readComposite: loadProjectDocumentComposite, readProject: loadProjectStrict, readHeader: loadProjectDocumentSnapshotHeader, readResource: loadProjectDocumentSnapshotResource,
  build: buildCreativeSeriesDocumentV1,
  createCompositor: () => {
    const compositor = new Compositor(document.createElement('canvas'));
    return { install: (layer, source) => compositor.installLayerPixelsChecked(layer, source.width, source.height, source.data),
      read: (value) => compositor.readCompositePixelsSrgb(value), release: (id) => compositor.disposeLayerResource(id),
      lost: () => compositor.isContextLost(), dispose: () => compositor.dispose() };
  },
  createUrl: (png) => URL.createObjectURL(new Blob([new Uint8Array(png)], { type: 'image/png' })),
  revokeUrl: (url) => URL.revokeObjectURL(url),
};

/** One disposable source/context, actual full-size nodes, and a private hash-only artifact registry. */
export function createCreativeSeriesRenderHostV1(overrides: Partial<CreativeSeriesRenderHostDepsV1> = {}): Readonly<{ port: CreativeSeriesRenderPortV1; registry: CreativeSeriesArtifactRegistryV1 }> {
  const deps = { ...defaults, ...overrides };
  const registry = createCreativeSeriesArtifactRegistryV1();
  let compositor: SeriesCompositor | null = null;
  let disposed = false; let busy = false;
  const current = async (request: CreativeSeriesRenderRequestV1): Promise<boolean> => {
    const project = await deps.readProject(request.projectId);
    const ref = project?.documents.find((value) => value.id === request.head.documentRefId);
    return !!ref && ref.source.kind === 'snapshot' && ref.source.tileDocumentId === request.head.headTileId
      && (ref.revisionAtAdd ?? 0) === request.head.snapshotRevision;
  };
  const port: CreativeSeriesRenderPortV1 = {
    async render(input, signal): Promise<CreativeSeriesRenderResultV1> {
      if (disposed || busy || signal.aborted) return { status: 'refused', reason: 'preservation-unverifiable' };
      const request = Object.freeze({ ...input, head: Object.freeze({ ...input.head }) });
      if (!['probe', 'reference', 'candidate'].includes(request.purpose)
        || !Number.isInteger(request.exposureMilliEv) || Math.abs(request.exposureMilliEv) > 750 || request.exposureMilliEv % 50 !== 0
        || !Number.isInteger(request.temperatureOffsetPermille) || Math.abs(request.temperatureOffsetPermille) > 100 || request.temperatureOffsetPermille % 10 !== 0
        || request.purpose === 'reference' && (request.exposureMilliEv !== 0 || request.temperatureOffsetPermille !== 0)) return { status: 'refused', reason: 'unsupported-source' };
      busy = true;
      let installedLayer: string | null = null; let previewUrl: string | null = null;
      const active = () => !disposed && !signal.aborted && !compositor?.lost();
      try {
        if (!await current(request)) { registry.clear(); return { status: 'refused', reason: 'source-drift' }; }
        const header = await deps.readHeader(request.head.headTileId);
        if (!active() || !header || header.fidelity !== 'editable') return { status: 'refused', reason: 'unsupported-source' };
        const sourceDocument = keepAdjustmentAreas(structuredClone(header.document));
        const { width, height } = sourceDocument; const layer = sourceDocument.layers[0];
        if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > MAX_PIXELS || !layer) return { status: 'refused', reason: 'unsupported-source' };
        const inert = request.purpose === 'reference' || request.purpose === 'probe' && request.exposureMilliEv === 0 && request.temperatureOffsetPermille === 0;
        let before: SeriesPixels; let rendered: SeriesPixels;
        if (inert) {
          // Saved editable snapshots retain the full-size GL composite, including
          // the kept canary's adjustment graph. This never grants candidate authority.
          const composite = await deps.readComposite(request.head.headTileId);
          if (!composite || composite.width !== width || composite.height !== height || composite.data.length !== width * height * 4) return { status: 'refused', reason: 'preservation-unverifiable' };
          before = { width, height, data: new Uint8Array(composite.data) }; rendered = before;
        } else {
          const built = deps.build({ sourceDocument, sourceLayerId: layer.id,
            treatment: { templateId: 'exposure-temperature-v1', exposureMilliEv: request.exposureMilliEv, temperaturePermille: request.temperatureOffsetPermille },
            ownedEffectIds: ['series-exposure-effect', 'series-temperature-effect'], ownedAdjustmentLayerIds: ['series-exposure-layer', 'series-temperature-layer'] });
          if (!built.ok) return { status: 'refused', reason: 'unsupported-source' };
          const resourceId = header.layerSourceResourceIds.get(layer.id);
          if (!resourceId) return { status: 'refused', reason: 'unsupported-source' };
          const loaded = await deps.readResource(request.head.headTileId, resourceId);
          if (!active() || !loaded || loaded.width !== width || loaded.height !== height || loaded.data.length !== width * height * 4) return { status: 'refused', reason: 'preservation-unverifiable' };
          const source = { width, height, data: new Uint8Array(loaded.data) };
          for (let offset = 3; offset < source.data.length; offset += 4) if (source.data[offset] !== 255) return { status: 'refused', reason: 'unsupported-source' };
          compositor ??= deps.createCompositor();
          if (!active() || !compositor.install(layer, source)) return { status: 'refused', reason: 'preservation-unverifiable' };
          installedLayer = layer.id;
          const original = compositor.read(sourceDocument);
          before = { width: original.width, height: original.height, data: new Uint8Array(original.data) };
          rendered = compositor.read(built.document);
        }
        const after = { width: rendered.width, height: rendered.height, pixels: new Uint8Array(rendered.data) };
        if (before.width !== width || before.height !== height || after.width !== width || after.height !== height) return { status: 'refused', reason: 'preservation-unverifiable' };
        const verdict = proveProjectSeriesOutputV1({ width: before.width, height: before.height, pixels: before.data }, after);
        if (verdict !== 'passed' || !active()) return { status: 'refused', reason: verdict === 'clipping-increased' ? verdict : 'preservation-unverifiable' };
        for (let offset = 3; offset < before.data.length; offset += 4) if (before.data[offset] !== 255) return { status: 'refused', reason: 'unsupported-source' };
        const sourcePixelDigest = await sha256Bytes(before.data, { domain: 'creative-series-source-rgba-v1' });
        const outputPixelDigest = await sha256Bytes(after.pixels, { domain: 'creative-series-output-rgba-v1' });
        const candidateDigest = await digestCanonicalJson({ projectId: request.projectId, head: request.head, width, height, sourcePixelDigest, outputPixelDigest,
          exposureMilliEv: request.exposureMilliEv, temperatureOffsetPermille: request.temperatureOffsetPermille }, BUDGET, { domain: 'creative-series-candidate-v1' });
        const proofDigest = await digestCanonicalJson({ candidateDigest, width, height, sourcePixelDigest, outputPixelDigest, graph: 'document-exposure-temperature-v1', fullSizeProof: 'passed' }, BUDGET, { domain: 'creative-series-proof-v1' });
        const sample = projectSeriesRehearsalSampleV1({ width: after.width, height: after.height, data: after.pixels });
        const png = new Uint8Array(encodeRgba8Png(sample));
        const previewDigest = await sha256Bytes(png, { domain: 'creative-series-preview-png-v1' });
        if (!active() || !await current(request)) { registry.clear(); return { status: 'refused', reason: 'source-drift' }; }
        previewUrl = deps.createUrl(png);
        const ownedUrl = previewUrl;
        const token = registry.retain({ request, width, height, sourcePixelDigest, outputPixelDigest, candidateDigest, proofDigest, previewDigest, previewUrl }, () => deps.revokeUrl(ownedUrl));
        if (!token) return { status: 'refused', reason: 'preservation-unverifiable' };
        previewUrl = null;
        return { status: 'rendered', width, height, pixels: after.pixels, candidateDigest, proofDigest, previewDigest, previewUrl: ownedUrl, token };
      } catch { return { status: 'refused', reason: 'preservation-unverifiable' }; }
      finally {
        if (previewUrl) deps.revokeUrl(previewUrl);
        if (installedLayer && compositor && !disposed) compositor.release(installedLayer);
        busy = false;
      }
    },
    release: (token) => registry.release(token),
    dispose: () => { if (disposed) return; disposed = true; registry.clear(); compositor?.dispose(); compositor = null; },
  };
  return { port, registry };
}

/** First-use production adapter. The UI receives only this closure, never a durable grant. */
export function createCreativeSeriesSubmissionHostV1(registry: CreativeSeriesArtifactRegistryV1, origin?: CreativeSeriesSourceBindingV1) {
  let disposed = false;
  let ownsTransient = () => false;
  type Core = ReturnType<typeof import('@/lib/automation/project/jobs/creativeSeriesJobPort').createCreativeSeriesSubmissionCoreV1>;
  let core: Core | null = null;
  let starting: Promise<Core> | null = null;
  const getCore = () => starting ??= (async () => {
    const [jobs, assignments, tabs, links, editor, snapshots, store] = await Promise.all([
      import('@/lib/automation/project/jobs/creativeSeriesJobPort'),
      import('@/lib/automation/agent/delegation/agentAssignmentStore'), import('@/state/documentTabsStore'), import('@/ui/projects/projectDocumentLinkage'),
      import('@/state/editorStore'), import('@/lib/library/projectDocuments'), import('@/state/automationJobsStore'),
    ]);
    ownsTransient = () => !!origin && isCreativeSeriesOwnedTransientV1({ runId: origin.runId, sourceDocument: origin.sourceDocument, currentDocument: editor.useEditorStore.getState().document });
    core = jobs.createCreativeSeriesSubmissionCoreV1(registry, {
      readProject: loadProjectStrict,
      isAccountBoundBackup: (projectId) => (
        projectSyncAuthorityProjection(useLibraryStore.getState(), projectId) !== 'local-only'
      ),
      assignmentCurrent: async (id, digest, projectId) => {
        const result = await assignments.listAgentAssignmentsV1();
        return result.status === 'ready' && result.assignments.some(value => value.id === id && value.recordDigest === digest && value.lifecycle !== 'closed' && value.scope.kind === 'project' && value.scope.projectId === projectId);
      },
      isOpen: (projectId, refId) => {
        const open = (document: Document | null | undefined) => { const link = document && links.getProjectDocumentLink(document.id); return link?.projectId === projectId && link.refId === refId; };
        return open(editor.useEditorStore.getState().document) || tabs.useDocumentTabsStore.getState().tabs.some(tab => open(tab.session?.document));
      },
      interruptUnclaimed: async (jobId, plan) => {
        const { automationJobsDatabase } = await import('@/lib/automation/project/jobs/database');
        const result = await automationJobsDatabase.interruptUnclaimedCreativeSeries(jobId, plan);
        if (result.status === 'updated') await store.useAutomationJobsStore.getState().refresh();
        return result;
      },
      submit: value => store.useAutomationJobsStore.getState().submit(value), register: (jobId, execution) => registerCreativeSeriesExecutionV1(jobId, execution, origin),
      readComposite: snapshots.loadProjectDocumentComposite, deleteSnapshot: snapshots.deleteProjectDocumentSnapshotStrict, now: () => Date.now(),
    });
    if (disposed) core.dispose();
    return core;
  })();
  return {
    async submit(input: import('@/lib/automation/project/jobs/creativeSeriesJobPort').CreativeSeriesSubmissionV1, signal: AbortSignal): Promise<import('@/lib/automation/project/jobs/creativeSeriesJobPort').CreativeSeriesSubmitResultV1> {
      if (disposed) return { status: 'refused' };
      try { return await (await getCore()).submit(input, signal); } catch { return { status: 'refused' }; }
    },
    isExecutingTarget: () => core?.isExecutingTarget() ?? false,
    isOwnedTransient: () => ownsTransient(),
    dispose: () => { disposed = true; core?.dispose(); },
  };
}
