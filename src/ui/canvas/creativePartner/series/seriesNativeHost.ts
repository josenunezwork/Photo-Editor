import { keepAdjustmentAreas } from '@/model/AdjustmentArea';
import { Compositor, type LayerResourceResidencyWitnessV1 } from '@/engine/Compositor';
import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import type { Document } from '@/model/Document';
import { createId, type Layer } from '@/model/Layer';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { loadProjectStrict, readProjectIncarnationV1 } from '@/lib/library/libraryDb';
import { loadProjectDocumentSnapshotHeader, loadProjectDocumentSnapshotResource, type ProjectDocumentSnapshotHeader, type ProjectDocumentSnapshotInput } from '@/lib/library/projectDocuments';
import type { LibraryProject } from '@/lib/library/types';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import type { CreativeAssignmentCompiledV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentDraftV1, CreativeAssignmentOperationValueV1, CreativeAssignmentRefusalV1, SeriesPreparedEvidenceV1, SeriesSourceHeadV1, SeriesTargetColorIntentV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseSeriesTargetColorIntentV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { createCreativeAssignmentDraftV1, verifyCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { compileCreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/ownedGraphCompiler';
import { classifyCreativePartnerExistingGraphV1 } from '@/lib/automation/agent/creativePartner/existingGraphAdmission';
import { creativeInitialSourceShapeIsEligibleV1 } from '@/lib/automation/agent/creative/regions/regionalCorrectionAdmission';
import { creativeSourcePixelsAreOpaqueV1 } from '@/lib/automation/agent/creative/regions/regionalCandidateAdmission';
import { creativePreservationAllocationBudgetV1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';
import { measureProjectSeriesV1, measureProjectSeriesNeutralV1, proveProjectSeriesOutputV1, type ProjectSeriesMeasurementsV1 } from '@/lib/automation/agent/project/projectSeriesMeasurements';
import { decideProjectSeriesExposureV1, PROJECT_SERIES_TEMPERATURE_SEARCH_V1, projectSeriesNeutralCandidateQualifiesV1 } from '@/lib/automation/agent/project/projectSeriesDecision';
import type { SeriesNativeArtifactEvidenceV1 } from '@/lib/automation/agent/creativePartner/series/seriesArtifactRegistry';
import { projectSeriesRehearsalSampleV1 } from '@/ui/automation/agentRun/project/projectSeriesRehearsalAdapter';
import { proveCreativePartnerMaskedGraphV1, type CreativePartnerNativeProofV1 } from '@/ui/canvas/agent/creativePartnerNativeProof';
import { projectSyncAuthorityProjection, useLibraryStore } from '@/state/libraryStore';

export interface SeriesNativeSourceV1 { readonly projectId: string; readonly projectIncarnation: string; readonly head: SeriesSourceHeadV1 }
export type SeriesNativeRequestV1 = SeriesNativeSourceV1 & (
  | Readonly<{ mode: 'initial'; assignmentId: string; draftId: string; intentRevision: number; values: readonly CreativeAssignmentOperationValueV1[]; anchor: ProjectSeriesMeasurementsV1 | null; colorIntent?: SeriesTargetColorIntentV1 }>
  | Readonly<{ mode: 'exact-rebuild'; draft: CreativeAssignmentDraftV1; evidence: SeriesPreparedEvidenceV1 }>
);
export type SeriesNativeResultV1 = Readonly<{ code: 'refused'; reason: CreativeAssignmentRefusalV1 }> | Readonly<{
  code: 'prepared'; token: object; draft: CreativeAssignmentDraftV1; evidence: SeriesPreparedEvidenceV1;
  measurements: ProjectSeriesMeasurementsV1 | null; unchanged: boolean;
}>;
export interface SeriesNativeSourcePreviewV1 { readonly token: object; readonly width: number; readonly height: number; readonly sourceDigest: string; readonly previewUrl: string }
export type SeriesNativeInspectionV1 = Readonly<{ code: 'refused'; reason: CreativeAssignmentRefusalV1 }> | Readonly<{ code: 'inspected'; sourceDigest: string; measurements: ProjectSeriesMeasurementsV1 | null; preview?: SeriesNativeSourcePreviewV1 }>;
export interface SeriesNativeRendererV1 {
  install(layer: Layer, pixels: PixelBuffer): boolean;
  installMask(layer: Layer, pixels: PixelBuffer): boolean;
  raw(document: Document, layerId?: string): RawTextureSnapshot | null;
  composite(document: Document): PixelBuffer;
  prove(source: Document, compiled: CreativeAssignmentCompiledV1, draft: CreativeAssignmentDraftV1, isCurrent: () => boolean): Promise<CreativePartnerNativeProofV1 | null>;
  deep(): boolean; lost(): boolean; dispose(): void;
}
export interface SeriesNativeHostDepsV1 {
  readProject(id: string): Promise<LibraryProject | null>;
  readIncarnation(id: string): Promise<string | null>;
  readHeader(tileId: string): Promise<ProjectDocumentSnapshotHeader | null>;
  readResource(tileId: string, resourceId: string): Promise<PixelBuffer | null>;
  createRenderer(): SeriesNativeRendererV1;
  createUrl(png: Uint8Array): string; revokeUrl(url: string): void;
  cloudBackupAllowsLocalMutation(projectId: string): boolean;
}
const defaults: SeriesNativeHostDepsV1 = {
  readProject: loadProjectStrict, readIncarnation: readProjectIncarnationV1,
  readHeader: loadProjectDocumentSnapshotHeader, readResource: loadProjectDocumentSnapshotResource,
  createUrl: png => URL.createObjectURL(new Blob([new Uint8Array(png)], { type: 'image/png' })), revokeUrl: url => URL.revokeObjectURL(url),
  cloudBackupAllowsLocalMutation: projectId => (
    projectSyncAuthorityProjection(useLibraryStore.getState(), projectId) === 'local-only'
  ),
  createRenderer() {
    const renderer = new Compositor(document.createElement('canvas'));
    const witnesses = new Map<string, LayerResourceResidencyWitnessV1>();
    const capture = (layer: Layer, pixels: PixelBuffer): boolean => {
      const witness = renderer.captureLayerResourceWitness(layer.id, pixels.width, pixels.height);
      if (!witness) return false;
      witnesses.set(layer.id, witness); return true;
    };
    return {
      install(layer, pixels) {
        if (!renderer.layerResourceAbsent(layer.id)) return false;
        // Ordinary native snapshot hydration has a quantized RGBA8 fallback. The
        // strict generated-text installer instead requires an exact sRGB byte roundtrip.
        renderer.uploadPixelsToLayer(layer.id, pixels.width, pixels.height, pixels.data);
        return capture(layer, pixels);
      },
      installMask(layer, pixels) {
        const mask = new Float32Array(pixels.width * pixels.height);
        for (let index = 0; index < mask.length; index++) mask[index] = pixels.data[index * 4]! / 255;
        renderer.resources.uploadMaskDataTopDown(layer.id, pixels.width, pixels.height, mask);
        return capture(layer, pixels);
      },
      raw: (value, layerId) => { renderer.invalidate(); return renderer.captureCreativeNativeSnapshot(value, layerId); },
      composite: value => { renderer.invalidate(); return renderer.readCompositePixelsSrgb(value); },
      prove: (sourceDocument, compiled, draft, isCurrent) => proveCreativePartnerMaskedGraphV1({ renderer, sourceDocument, compiled, draft, masks: [], protection: null, isCurrent }),
      deep: () => renderer.deepColorReadbackSupported(), lost: () => renderer.isContextLost() || [...witnesses.values()].some(witness => !renderer.layerResourceWitnessMatches(witness)), dispose: () => renderer.dispose(),
    };
  },
};
const refused = (reason: CreativeAssignmentRefusalV1): SeriesNativeResultV1 => ({ code: 'refused', reason });
const validPixels = (pixels: PixelBuffer | null, width: number, height: number): pixels is PixelBuffer => !!pixels
  && pixels.width === width && pixels.height === height && pixels.data.length === width * height * 4;
const sameEvidence = (left: SeriesPreparedEvidenceV1, right: SeriesPreparedEvidenceV1) => left.draftId === right.draftId
  && left.graphDigest === right.graphDigest && left.sourceDigest === right.sourceDigest && left.outputDigest === right.outputDigest && left.proofDigest === right.proofDigest;

/** Detached Library source only. Preparation exposes no snapshot save or Library version method. */
export function createSeriesNativeHostV1(overrides: Partial<SeriesNativeHostDepsV1> = {}) {
  const deps = { ...defaults, ...overrides };
  let disposed = false; let busy = false; let saving = false; let totalPreviewBytes = 0;
  let activeRenderer: SeriesNativeRendererV1 | null = null;
  let sourcePreview: { token: object; pixels: PixelBuffer; url: string } | null = null;
  const releaseSource = (token: object) => {
    if (sourcePreview?.token !== token) return;
    const url = sourcePreview.url; sourcePreview = null; deps.revokeUrl(url);
  };
  const disposedRenderers = new WeakSet<SeriesNativeRendererV1>();
  const disposeRenderer = (renderer: SeriesNativeRendererV1 | null) => {
    if (!renderer || disposedRenderers.has(renderer)) return;
    disposedRenderers.add(renderer); renderer.dispose();
  };
  const tickets = new Map<object, { evidence: SeriesNativeArtifactEvidenceV1; request: SeriesNativeSourceV1; snapshot: ProjectDocumentSnapshotInput | null }>();
  const release = (token: object) => {
    const entry = tickets.get(token);
    if (!entry) return;
    tickets.delete(token); totalPreviewBytes -= entry.evidence.previewBytes;
    deps.revokeUrl(entry.evidence.previewUrl);
  };
  const current = async (request: SeriesNativeSourceV1): Promise<boolean> => {
    if (disposed || await deps.readIncarnation(request.projectId) !== request.projectIncarnation) return false;
    const project = await deps.readProject(request.projectId);
    const ref = project?.documents.find(entry => entry.id === request.head.documentRefId);
    return !!project && deps.cloudBackupAllowsLocalMutation(request.projectId) && !!ref && ref.source.kind === 'snapshot'
      && ref.source.tileDocumentId === request.head.headTileDocumentId && (ref.revisionAtAdd ?? null) === request.head.headRevisionAtAdd
      && (ref.versions?.length ?? 0) === request.head.versionCount;
  };
  const execute = async (input: SeriesNativeRequestV1 | (SeriesNativeSourceV1 & { mode: 'inspect'; includePreview: boolean }), signal: AbortSignal): Promise<SeriesNativeResultV1 | SeriesNativeInspectionV1> => {
    if (disposed || busy || saving || sourcePreview !== null || [...tickets.values()].some(entry => entry.snapshot !== null)) return refused('busy');
    // A Stop is a cancellation, not a busy host: an attempt that never starts
    // because its signal is already aborted reports the outcome it actually had.
    if (signal.aborted) return refused('cancelled');
    let request: typeof input;
    try { request = JSON.parse(canonicalStableJson(input, { maxDepth: 16, maxNodes: 4096, maxStringCodeUnits: 32768, maxUtf8Bytes: 131072 })) as typeof input; }
    catch { return refused('invalid-input'); }
    if (!['initial', 'exact-rebuild', 'inspect'].includes(request.mode)) return refused('invalid-input');
    if (request.mode !== 'inspect' && tickets.size >= (request.mode === 'exact-rebuild' ? 24 : 23)) return refused('capacity');
    busy = true;
    let renderer: SeriesNativeRendererV1 | null = null; let previewUrl: string | null = null;
    const active = () => !disposed && !signal.aborted && !renderer?.lost();
    // Every non-throwing guard below fires for several different reasons, and an
    // aborted signal is one of them. Stop mid-render is a cancelled attempt, not a
    // missing proof or a changed source: report the reason the attempt actually had
    // so the person is told their Stop landed rather than that checking failed.
    const stop = (reason: CreativeAssignmentRefusalV1): SeriesNativeResultV1 => refused(signal.aborted ? 'cancelled' : reason);
    try {
      if (!await current(request) || !active()) return stop('stale-source');
      const header = await deps.readHeader(request.head.headTileDocumentId);
      if (!header || header.fidelity !== 'editable' || !active()) return stop('unsupported');
      const source = keepAdjustmentAreas(structuredClone(header.document)); const { width, height } = source;
      if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > 3_000_000) return refused('capacity');
      const pristine = creativeInitialSourceShapeIsEligibleV1(source);
      const topology = pristine ? null : classifyCreativePartnerExistingGraphV1(source);
      if (!pristine && topology?.code !== 'topology-supported') return refused('unsupported');
      const rasterIds = topology?.code === 'topology-supported' ? topology.requiredRasterLayerIds : [source.layers[0]!.id];
      const maskIds = topology?.code === 'topology-supported' ? topology.requiredMaskLayerIds : [];
      renderer = deps.createRenderer(); activeRenderer = renderer;
      const retainedResourceBytes = (rasterIds.length + maskIds.length + 2) * width * height * 4 + totalPreviewBytes;
      // Kept conservative: this host runs its own renderer and its own retained-resource ledger
      // (`retainedResourceBytes` above), and the CP10 carrier census did not walk it, so it keeps the
      // pre-measurement blanket term rather than borrowing another path's receipt.
      if (!creativePreservationAllocationBudgetV1(width, height, renderer.deep() ? 'rgba16f-float32' : 'rgba8',
        retainedResourceBytes + 32 * 1024 * 1024, 'conservative-default').allowed) return refused('capacity');
      const layers = new Map<string, PixelBuffer>(); const masks = new Map<string, PixelBuffer>();
      for (const id of rasterIds) {
        const resourceId = header.layerSourceResourceIds.get(id); const layer = source.layers.find(entry => entry.id === id)!;
        const pixels = resourceId ? await deps.readResource(request.head.headTileDocumentId, resourceId) : null;
        if (!active() || !validPixels(pixels, width, height)) return stop('proof-unavailable');
        const owned = { width, height, data: new Uint8Array(pixels.data) };
        if (!renderer.install(layer, owned)) return refused('proof-unavailable');
        layers.set(id, owned);
      }
      for (const id of maskIds) {
        const resourceId = header.layerMaskResourceIds.get(id); const layer = source.layers.find(entry => entry.id === id)!;
        const pixels = resourceId ? await deps.readResource(request.head.headTileDocumentId, resourceId) : null;
        if (!active() || !validPixels(pixels, width, height)) return stop('proof-unavailable');
        const owned = { width, height, data: new Uint8Array(pixels.data) };
        if (!renderer.installMask(layer, owned)) return refused('proof-unavailable');
        masks.set(id, owned);
      }
      const opaqueIds = topology?.code === 'topology-supported' ? topology.opaqueRasterLayerIds : rasterIds;
      for (const id of opaqueIds) if (!creativeSourcePixelsAreOpaqueV1(renderer.raw(source, id))) return refused('unsupported');
      const sourceDigest = await (async () => {
        const raw = renderer!.raw(source, pristine ? source.layers[0]!.id : undefined);
        if (!raw || !creativeSourcePixelsAreOpaqueV1(raw)) return null;
        return sha256Bytes(new Uint8Array(raw.data.buffer, raw.data.byteOffset, raw.data.byteLength).slice());
      })();
      if (!sourceDigest || !active()) return stop('proof-unavailable');
      const beforeReadback = renderer.composite(source);
      const before = { width: beforeReadback.width, height: beforeReadback.height, data: new Uint8Array(beforeReadback.data) };
      if (!validPixels(before, width, height)) return refused('proof-unavailable');
      const measurements = measureProjectSeriesV1({ width, height, pixels: before.data });
      if (request.mode === 'inspect') {
        if (!active() || !await current(request) || !active()) return stop('stale-source');
        if (request.includePreview) {
          const png = new Uint8Array(encodeRgba8Png(before));
          if (png.byteLength > 12 * 1024 * 1024 || !active()) return stop('capacity');
          const url = deps.createUrl(png); const token = Object.freeze({});
          sourcePreview = { token, pixels: before, url };
          return { code: 'inspected', sourceDigest, measurements, preview: Object.freeze({ token, width, height, sourceDigest, previewUrl: url }) };
        }
        return { code: 'inspected', sourceDigest, measurements };
      }
      const colorIntent = request.mode === 'initial' ? parseSeriesTargetColorIntentV1(request.colorIntent ?? { kind: 'match-kept' }) : null;
      if (request.mode === 'initial' && !colorIntent) return refused('invalid-input');
      if (colorIntent?.kind === 'neutral-patch') {
        const inspected = colorIntent.sourceHead;
        if (colorIntent.sourceDigest !== sourceDigest || inspected.documentRefId !== request.head.documentRefId
          || inspected.headTileDocumentId !== request.head.headTileDocumentId || inspected.headRevisionAtAdd !== request.head.headRevisionAtAdd
          || inspected.versionCount !== request.head.versionCount) return refused('stale-source');
        if (!measureProjectSeriesNeutralV1({ width, height, pixels: before.data }, colorIntent.rect)) return refused('needs-clarification');
      }
      let draft: CreativeAssignmentDraftV1 | null;
      if (request.mode === 'exact-rebuild') draft = await verifyCreativeAssignmentDraftV1(request.draft);
      else {
        if (!Array.isArray(request.values) || request.values.length < 1 || request.values.length > 2
          || request.values.some(value => value.kind !== 'exposure' && (value.kind !== 'temperature' || value.tintPermille !== 0))) return refused('unsupported');
        const exposure = request.anchor ? decideProjectSeriesExposureV1(request.anchor, measurements) : null;
        if (exposure?.status === 'exception') return refused('needs-clarification');
        const values = request.values.filter(value => colorIntent?.kind !== 'preserve-mood' || value.kind !== 'temperature')
          .map(value => value.kind === 'exposure' && exposure?.status === 'measured' ? { ...value, exposureMilliEv: value.exposureMilliEv + exposure.exposureMilliEv } : value);
        if (exposure?.status === 'measured' && exposure.exposureMilliEv !== 0 && !values.some(value => value.kind === 'exposure'))
          values.unshift({ kind: 'exposure', exposureMilliEv: exposure.exposureMilliEv });
        draft = await createCreativeAssignmentDraftV1({ assignmentId: request.assignmentId, branchId: request.draftId, parentBranchId: null,
          intentRevision: request.intentRevision, graph: { version: 'creative-assignment-graph-v1', sourceDigest, regions: [], protection: null,
            operations: values.map(value => ({ ...value, instanceId: `series-${value.kind}`, scope: { kind: 'whole-photo' } })) } });
      }
      if (!draft || draft.sourceDigest !== sourceDigest || draft.graph.regions.length !== 0 || draft.graph.protection !== null
        || draft.graph.operations.some(value => value.scope.kind !== 'whole-photo' || value.kind !== 'exposure' && (value.kind !== 'temperature' || value.tintPermille !== 0)) || !active()) return stop('stale-source');
      const nativeEffects = new Map<string, string>();
      const adjustmentLayerId = topology?.code === 'topology-supported' && topology.tier === 'S3' ? createId('cp-series-adjustment') : null;
      const compile = (candidate: CreativeAssignmentDraftV1) => compileCreativeAssignmentGraphV1({ sourceDocument: source, anchorDocument: source, graph: candidate.graph, regions: [],
        // Series graphs are whole-photo only (regions and protection are refused above), so the one
        // remaining native strategy compiles exactly the adjustment layer the carrier shape did.
        ownedIds: { strategy: 'masked-adjustment-v1', regionAdjustments: [], protectionLayerId: null, baseLayerId: source.layers[0]!.id, adjustmentLayerId,
          globalEffects: candidate.graph.operations.map(operation => {
            let effectId = nativeEffects.get(operation.instanceId);
            if (!effectId) { effectId = createId('cp-series-effect'); nativeEffects.set(operation.instanceId, effectId); }
            return { instanceId: operation.instanceId, effectId };
          }) } });
      let compiled = compile(draft);
      if (compiled.code !== 'compiled') return compiled;
      const readComposite = (document: Document): PixelBuffer => { const read = renderer!.composite(document); return { width: read.width, height: read.height, data: new Uint8Array(read.data) }; };
      let after = readComposite(compiled.document);
      if (colorIntent?.kind === 'neutral-patch') {
        const reference = measureProjectSeriesNeutralV1({ width, height, pixels: after.data }, colorIntent.rect);
        if (!reference) return refused('needs-clarification');
        const base = draft; let qualified = false;
        // The finite ordered search chooses the smallest correction; native resource IDs
        // remain fixed within this attempt so intermediate candidates cannot grow GPU residency.
        for (const offset of PROJECT_SERIES_TEMPERATURE_SEARCH_V1) {
          if (!active()) return refused('cancelled');
          let candidate = base;
          if (offset !== 0) {
            const operations = base.graph.operations.map(operation => operation.kind === 'temperature'
              ? { ...operation, temperaturePermille: operation.temperaturePermille + offset } : operation);
            if (!operations.some(operation => operation.kind === 'temperature')) operations.push({ instanceId: 'series-temperature', scope: { kind: 'whole-photo' }, kind: 'temperature', temperaturePermille: offset, tintPermille: 0 });
            const parsed = await createCreativeAssignmentDraftV1({ assignmentId: base.assignmentId, branchId: base.branchId, parentBranchId: base.parentBranchId,
              intentRevision: base.intentRevision, graph: { ...base.graph, operations } });
            if (!parsed) continue;
            candidate = parsed;
          }
          const next = offset === 0 ? compiled : compile(candidate);
          if (next.code !== 'compiled') continue;
          const pixels = offset === 0 ? after : readComposite(next.document);
          if (!validPixels(pixels, width, height) || !projectSeriesNeutralCandidateQualifiesV1(reference,
            measureProjectSeriesNeutralV1({ width, height, pixels: pixels.data }, colorIntent.rect))
            || proveProjectSeriesOutputV1({ width, height, pixels: before.data }, { width, height, pixels: pixels.data }) !== 'passed') continue;
          draft = candidate; compiled = next; after = pixels; qualified = true; break;
        }
        if (!qualified) return refused('needs-clarification');
      }
      if (!validPixels(after, width, height) || proveProjectSeriesOutputV1({ width, height, pixels: before.data }, { width, height, pixels: after.data }) !== 'passed') return refused('proof-unavailable');
      const proof = await renderer.prove(source, compiled, draft, active);
      if (!proof || !active()) return stop('proof-unavailable');
      const evidence: SeriesPreparedEvidenceV1 = Object.freeze({ draftId: draft.branchId, graphDigest: draft.graphDigest, sourceDigest,
        outputDigest: proof.nativeDigest, proofDigest: proof.proofDigest });
      if (request.mode === 'exact-rebuild' && !sameEvidence(evidence, request.evidence)) return refused('proof-unavailable');
      const unchanged = sourceDigest === proof.nativeDigest;
      const png = new Uint8Array(encodeRgba8Png(projectSeriesRehearsalSampleV1(after)));
      if (png.byteLength > 256 * 1024 || totalPreviewBytes + png.byteLength > 4 * 1024 * 1024) return refused('capacity');
      if (!active() || !await current(request) || !active()) return stop('stale-source');
      previewUrl = deps.createUrl(png);
      const token = Object.freeze({}); const ownedUrl = previewUrl;
      const nativeEvidence = Object.freeze({ sourceDigest, graphDigest: draft.graphDigest, outputDigest: proof.nativeDigest,
        proofDigest: proof.proofDigest, previewUrl: ownedUrl, previewBytes: png.byteLength });
      const snapshot: ProjectDocumentSnapshotInput | null = request.mode === 'exact-rebuild' ? { document: compiled.document, fidelity: 'editable',
        composite: { width, height, data: new Uint8Array(after.data) }, readLayerPixels: layer => layers.get(layer.id) ?? null,
        readMaskPixels: layer => masks.get(layer.id) ?? null, savedSelections: header.savedSelections } : null;
      tickets.set(token, { evidence: nativeEvidence, request: { projectId: request.projectId, projectIncarnation: request.projectIncarnation, head: request.head }, snapshot });
      totalPreviewBytes += png.byteLength; previewUrl = null;
      return { code: 'prepared', token, draft, evidence, measurements, unchanged };
    } catch { return refused(active() ? 'proof-unavailable' : 'cancelled'); }
    finally { if (previewUrl) deps.revokeUrl(previewUrl); disposeRenderer(renderer); if (activeRenderer === renderer) activeRenderer = null; busy = false; }
  };
  const prepare = async (input: SeriesNativeRequestV1, signal: AbortSignal): Promise<SeriesNativeResultV1> => {
    const result = await execute(input, signal);
    return result.code === 'inspected' ? refused('invalid-input') : result;
  };
  return {
    preparation: { releaseSource,
      assessNeutral: (token: object, rect: Readonly<{ x: number; y: number; width: number; height: number }>) => {
        if (disposed || sourcePreview?.token !== token) return null;
        const result = measureProjectSeriesNeutralV1({ width: sourcePreview.pixels.width, height: sourcePreview.pixels.height, pixels: sourcePreview.pixels.data }, rect);
        return result ? Object.freeze({ reliableSamples: result.valid, meanChroma: result.meanChroma, meanLightness: result.meanLightness }) : null;
      },
      inspectSource: async (input: SeriesNativeSourceV1, signal: AbortSignal, includePreview = false): Promise<SeriesNativeInspectionV1> => {
      const result = await execute({ ...input, mode: 'inspect', includePreview }, signal);
      return result.code === 'prepared' ? { code: 'refused', reason: 'invalid-input' } : result;
    }, prepare: (input: Extract<SeriesNativeRequestV1, { mode: 'initial' }>, signal: AbortSignal) => prepare(input, signal), release },
    publication: {
      rebuild: (input: Extract<SeriesNativeRequestV1, { mode: 'exact-rebuild' }>, signal: AbortSignal) => prepare(input, signal),
      async withSnapshot<T>(token: object, signal: AbortSignal, save: (snapshot: ProjectDocumentSnapshotInput) => Promise<T>): Promise<T | null> {
        const entry = tickets.get(token);
        if (!entry?.snapshot || disposed || saving || signal.aborted) return null;
        const snapshot = entry.snapshot; entry.snapshot = null; saving = true;
        try {
          if (!await current(entry.request) || disposed || signal.aborted) return null;
          // The save callback is owned by final Keep; this port cannot change any Library head.
          return await save(snapshot);
        } finally { saving = false; }
      },
    },
    evidence: { read: (token: object): SeriesNativeArtifactEvidenceV1 | null => disposed ? null : tickets.get(token)?.evidence ?? null, release },
    dispose() { if (disposed) return; disposed = true; if (sourcePreview) releaseSource(sourcePreview.token); for (const token of [...tickets.keys()]) release(token); disposeRenderer(activeRenderer); activeRenderer = null; },
  };
}
