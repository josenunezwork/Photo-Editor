/**
 * Process-local coordinator for the two deliberately human-operated output
 * seams: browser downloads and embedded document copies.  It owns neither
 * React state nor provider authority; callers supply local witnesses and the
 * canvas-owned operations.
 */
import {
  consumeAgentExportGrantV1,
  createAgentExportReceiptV1,
  digestAgentExportGrantDescriptorV1,
  mintAgentExportGrantV1,
  mintAgentExportReviewTokenV1,
  parseAgentExportGrantDescriptorV1,
  type AgentExportBackgroundV1,
  type AgentExportFileRequestV1,
  type AgentExportFormatV1,
  type AgentExportGrantDescriptorV1,
  type AgentExportReceiptV1,
  type AgentExportScopeV1,
} from '@/lib/automation/agent/trust/agentExportAuthority';
import type { AutomationCanvasActions, PreparedReviewedExport } from '@/lib/automation/agent/canvasPort';
import { exportExtension } from '@/lib/export/encode';
import {
  executePlaceLinkedDocument,
  issueHumanReviewedPlaceLinkedDocumentCapability,
  type PlaceLinkedDocumentResult,
  type PlaceLinkedDocumentWitness,
} from '@/lib/automation/agent/execution/placeLinkedDocument';
import { createAutomationReviewFenceV1, verifyAutomationReviewFenceV1, type AutomationReviewFenceV1 } from '@/lib/automation/core/reviewFence';
import { AUTOMATION_CORE_BUDGETS, digestCanonicalJson } from '@/lib/automation/core';
import type { Document } from '@/model/Document';
import type { AgentExportRequestV1 } from '@/lib/automation/agent/agentExportRequest';

export interface AgentOutputDocumentTab {
  /** Local display text only. Never pass this, IDs, or paths to a provider. */
  readonly label: string;
  readonly witness: PlaceLinkedDocumentWitness;
}

export interface AgentOutputCoordinatorRuntime {
  readonly actions: Pick<AutomationCanvasActions, 'discardPreparedExport' | 'downloadPreparedExport' | 'placeDocumentCompositeCopy' | 'prepareReviewedExport' | 'snapshotComposite'>;
  readonly currentTarget: () => AgentOutputDocumentTab | null;
  readonly openTabs: () => readonly AgentOutputDocumentTab[];
}

export interface LocalExportDeclaration {
  readonly background: AgentExportBackgroundV1;
  readonly filenamePattern: string;
  readonly filenamePrefix: string;
  readonly format: AgentExportFormatV1;
  /** Exact number of browser download attempts this local grant may make. */
  readonly count: number;
  readonly maxBytes: number;
  readonly maxPixels: number;
  readonly quality: number;
  readonly scale: number;
  readonly scope: AgentExportScopeV1;
}

/** Converts an already parsed agent proposal into the existing local review DTO. It mints no authority. */
export function localExportDeclarationFromAgentRequestV1(request: AgentExportRequestV1): LocalExportDeclaration {
  return Object.freeze({ background: request.background, count: request.count, filenamePattern: request.filenamePattern, filenamePrefix: request.filenamePrefix, format: request.format, maxBytes: request.maxBytes, maxPixels: request.maxPixels, quality: request.quality, scale: request.scale, scope: request.scope });
}

export interface PendingAgentExportReview {
  readonly declaration: LocalExportDeclaration;
  readonly descriptor: AgentExportGrantDescriptorV1;
  readonly document: Document;
  readonly generation: number;
  readonly previewUrl: string | null;
  readonly revision: number;
  readonly targetLabel: string;
}

export interface PreparedAgentExportReview {
  readonly declaration: LocalExportDeclaration;
  readonly document: Document;
  readonly fence: AutomationReviewFenceV1;
  readonly generation: number;
  /** Each artifact has been encoded locally before the final browser-I/O review. */
  readonly prepared: readonly PreparedReviewedExport[];
  readonly requests: readonly AgentExportFileRequestV1[];
  /** Process-local reservation consumed by the final browser-I/O boundary. */
  readonly reservation: object;
  readonly revision: number;
  readonly targetLabel: string;
}

export type AgentOutputResult =
  | Readonly<{ readonly code: 'prepared'; readonly review: PreparedAgentExportReview }>
  | Readonly<{ readonly code: 'download-requested'; readonly receipt: AgentExportReceiptV1 }>
  | Readonly<{ readonly code: 'export-uncertain'; readonly receipt: AgentExportReceiptV1 | null }>
  | Readonly<{ readonly code: 'stale' | 'unavailable' | 'invalid' }>;

function safeRunId(value: string): string {
  return value.replace(/[^A-Za-z0-9._:-]/g, '-').slice(0, 120) || 'local-output';
}

function expectedFileName(declaration: LocalExportDeclaration, index: number): string {
  return declaration.filenamePattern.replace('{index}', String(index)).replace('{format}', exportExtension(declaration.format));
}

function dataUrl(snapshot: Awaited<ReturnType<AutomationCanvasActions['snapshotComposite']>>): string | null {
  return snapshot?.dataUrl || null;
}

function validDeclaration(declaration: LocalExportDeclaration): boolean {
  return Number.isSafeInteger(declaration.count) && declaration.count >= 1 && declaration.count <= 8
    && Number.isSafeInteger(declaration.maxBytes) && declaration.maxBytes >= 1
    && Number.isSafeInteger(declaration.maxPixels) && declaration.maxPixels >= 1
    && Number.isFinite(declaration.scale) && declaration.scale >= 0.01 && declaration.scale <= 8
    && Number.isFinite(declaration.quality) && declaration.quality >= 0 && declaration.quality <= 1
    && declaration.maxBytes <= Math.floor(1_073_741_824 / declaration.count);
}

function requestFromPrepared(declaration: LocalExportDeclaration, prepared: PreparedReviewedExport, index: number): AgentExportFileRequestV1 {
  return Object.freeze({
    filename: expectedFileName(declaration, index), format: declaration.format, width: prepared.width, height: prepared.height,
    scale: declaration.scale, quality: declaration.quality, background: declaration.background, scope: declaration.scope,
    encodedBytes: declaration.maxBytes,
  });
}

function preparedMatchesDeclaration(prepared: PreparedReviewedExport, declaration: LocalExportDeclaration, index: number): boolean {
  return prepared.receiptStatus === 'prepared' && prepared.fileName === expectedFileName(declaration, index) && prepared.format === declaration.format
    && prepared.width >= 1 && prepared.height >= 1 && prepared.width * prepared.height <= declaration.maxPixels && prepared.byteLength <= declaration.maxBytes
    && prepared.previewArtifactDigest === prepared.digest && (prepared.previewKind === 'exact-artifact' || declaration.format === 'tiff')
    && /^[a-f0-9]{64}$/.test(prepared.digest);
}

/** Releases all remaining exact artifacts without performing browser I/O. */
export function releasePreparedAgentExportReview(runtime: AgentOutputCoordinatorRuntime, review: PreparedAgentExportReview | null | undefined): void {
  if (!review) return;
  for (const prepared of review.prepared) runtime.actions.discardPreparedExport(prepared.handle);
}

/** Creates an exact local preview and a non-authorizing review description. */
export async function createPendingAgentExportReview(
  runtime: AgentOutputCoordinatorRuntime,
  input: Readonly<{ declaration: LocalExportDeclaration; runId: string }>,
): Promise<PendingAgentExportReview | null> {
  const target = runtime.currentTarget();
  if (!target || !validDeclaration(input.declaration)) return null;
  const { document, revision, generation } = target.witness;
  const draft = {
    version: 'agent-export-grant-v1' as const,
    grantDigest: '0'.repeat(64),
    runId: safeRunId(input.runId), documentId: document.id, revision, generation,
    allowedFormats: [input.declaration.format], filenamePrefix: input.declaration.filenamePrefix,
    filenamePattern: input.declaration.filenamePattern, maxCount: input.declaration.count,
    scaleMin: input.declaration.scale, scaleMax: input.declaration.scale,
    qualityMin: input.declaration.quality, qualityMax: input.declaration.quality,
    allowedBackgrounds: [input.declaration.background], allowedScopes: [input.declaration.scope],
    // Scope dimensions can only be known after Canvas crops an active layer or
    // selection. The approved maximum is still exact and bounded; actual
    // dimensions are bound into the reservation only after preparation.
    maxPixels: input.declaration.maxPixels, maxEncodedBytes: input.declaration.maxBytes * input.declaration.count,
  } satisfies AgentExportGrantDescriptorV1;
  // Do not show an approvable-looking review for an invalid pattern, scope,
  // or bound. Parsing remains non-authorizing, but closes this UI seam before
  // any preview readback or grant fingerprint is created.
  if (!parseAgentExportGrantDescriptorV1(draft)) return null;
  const grantDigest = await digestAgentExportGrantDescriptorV1(draft);
  const descriptor: AgentExportGrantDescriptorV1 = Object.freeze({ ...draft, grantDigest });
  const preview = await runtime.actions.snapshotComposite({ expectedDocument: document, expectedRevision: revision, background: input.declaration.background, includeDataUrl: true, maxBytes: Math.min(input.declaration.maxBytes, 1_500_000), maxEdge: 1280, scope: input.declaration.scope });
  const live = runtime.currentTarget();
  if (!preview || !live || live.witness.document !== document || live.witness.revision !== revision || live.witness.generation !== generation) return null;
  return Object.freeze({ declaration: input.declaration, descriptor, document, generation, previewUrl: dataUrl(preview), revision, targetLabel: target.label });
}

/** Human approval is the only point that mints and immediately reserves export authority. */
export async function approvePendingAgentExportReview(
  runtime: AgentOutputCoordinatorRuntime,
  pending: PendingAgentExportReview,
): Promise<AgentOutputResult> {
  const target = runtime.currentTarget();
  if (!target || target.witness.document !== pending.document || target.witness.revision !== pending.revision || target.witness.generation !== pending.generation) return Object.freeze({ code: 'stale' });
  const reviewToken = await mintAgentExportReviewTokenV1({ descriptor: pending.descriptor, document: pending.document });
  const grant = reviewToken ? mintAgentExportGrantV1({ trustedHumanReviewToken: reviewToken, descriptor: pending.descriptor, document: pending.document }) : null;
  const prepared: PreparedReviewedExport[] = [];
  const previewMaxBytes = Math.max(16_384, Math.floor(1_500_000 / pending.declaration.count));
  try {
    for (let offset = 0; offset < pending.declaration.count; offset += 1) {
      const artifact = await runtime.actions.prepareReviewedExport({ expectedDocument: pending.document, expectedRevision: pending.revision, fileName: expectedFileName(pending.declaration, offset + 1), format: pending.declaration.format, quality: pending.declaration.quality, scale: pending.declaration.scale, background: pending.declaration.background, scope: pending.declaration.scope, maxBytes: pending.declaration.maxBytes, maxPixels: pending.declaration.maxPixels, previewMaxBytes, previewMaxEdge: 1280 });
      if (!artifact || !preparedMatchesDeclaration(artifact, pending.declaration, offset + 1) || prepared.some((previous) => previous.handle === artifact.handle)) throw new Error('prepared-artifact-mismatch');
      prepared.push(artifact);
    }
  } catch {
    for (const artifact of prepared) runtime.actions.discardPreparedExport(artifact.handle);
    return Object.freeze({ code: 'export-uncertain', receipt: null });
  }
  const live = runtime.currentTarget();
  if (!live || live.witness.document !== pending.document || live.witness.revision !== pending.revision || live.witness.generation !== pending.generation) {
    for (const artifact of prepared) runtime.actions.discardPreparedExport(artifact.handle);
    return Object.freeze({ code: 'stale' });
  }
  const requests = Object.freeze(prepared.map((artifact, offset) => requestFromPrepared(pending.declaration, artifact, offset + 1)));
  const reservation = consumeAgentExportGrantV1(grant, { runId: pending.descriptor.runId, document: pending.document, revision: pending.revision, generation: pending.generation, files: requests });
  if (!reservation.ok) {
    for (const artifact of prepared) runtime.actions.discardPreparedExport(artifact.handle);
    return Object.freeze({ code: reservation.reason === 'stale-document' ? 'stale' : 'invalid' });
  }
  try {
    const preparedExportDigest = await digestCanonicalJson(
      { artifactDigests: prepared.map((artifact) => artifact.digest), count: requests.length },
      AUTOMATION_CORE_BUDGETS.agentRunProtocol,
      { domain: 'gimpshop-web:prepared-export-set:v1' },
    );
    const fence = await createAutomationReviewFenceV1(pending.descriptor.runId, {
      kind: 'prepared-export', documentId: pending.document.id, revision: pending.revision,
      preparedExportDigest, exportCount: requests.length,
    });
    return Object.freeze({ code: 'prepared', review: Object.freeze({ declaration: pending.declaration, document: pending.document, fence, generation: pending.generation, prepared: Object.freeze(prepared), requests, reservation: reservation.reservation, revision: pending.revision, targetLabel: pending.targetLabel }) });
  } catch {
    for (const artifact of prepared) runtime.actions.discardPreparedExport(artifact.handle);
    return Object.freeze({ code: 'export-uncertain', receipt: createAgentExportReceiptV1(reservation.reservation, 'requested') });
  }
}

/** Final review check immediately precedes browser I/O. Any non-success is terminal uncertainty. */
export async function requestApprovedAgentExportDownload(
  runtime: AgentOutputCoordinatorRuntime,
  preparedReview: PreparedAgentExportReview,
): Promise<AgentOutputResult> {
  const encoded = preparedReview.prepared.map((artifact) => ({ digest: artifact.digest, encodedBytes: artifact.byteLength }));
  try {
    for (const artifact of preparedReview.prepared) {
      const result = await runtime.actions.downloadPreparedExport(artifact.handle, async () => {
        if (!await verifyAutomationReviewFenceV1(preparedReview.fence)) throw new Error('review-fence-invalid');
        const target = runtime.currentTarget();
        if (!target || target.witness.document !== preparedReview.document || target.witness.revision !== preparedReview.revision || target.witness.generation !== preparedReview.generation) throw new Error('review-fence-stale');
      });
      if (result.status !== 'download-requested') return Object.freeze({ code: 'export-uncertain', receipt: createAgentExportReceiptV1(preparedReview.reservation, 'uncertain', encoded) });
    }
    const receipt = createAgentExportReceiptV1(preparedReview.reservation, 'download-requested', encoded);
    return receipt ? Object.freeze({ code: 'download-requested', receipt }) : Object.freeze({ code: 'export-uncertain', receipt: null });
  } catch {
    return Object.freeze({ code: 'export-uncertain', receipt: createAgentExportReceiptV1(preparedReview.reservation, 'uncertain', encoded) });
  } finally {
    // Consumed handles are already absent; this releases untouched handles
    // after a stale/failed mid-batch browser handoff as well.
    releasePreparedAgentExportReview(runtime, preparedReview);
  }
}

export interface LocalCopyReview {
  readonly source: AgentOutputDocumentTab;
  readonly sourceDigest: string;
  readonly previewUrl: string | null;
  readonly target: AgentOutputDocumentTab;
}

/** The local person selects a tab; the provider has no representation of this choice. */
export async function createLocalCopyReview(runtime: AgentOutputCoordinatorRuntime, sourceDocumentId: string): Promise<LocalCopyReview | null> {
  const target = runtime.currentTarget();
  const source = runtime.openTabs().find((tab) => tab.witness.documentId === sourceDocumentId) ?? null;
  if (!target || !source || source.witness.document === target.witness.document) return null;
  const snapshot = await runtime.actions.snapshotComposite({ expectedDocument: source.witness.document, expectedRevision: source.witness.revision, includeDataUrl: true, includeSourceRawDigest: true, maxBytes: 1_500_000, maxEdge: 1280, scope: 'document' });
  const currentSource = runtime.openTabs().find((tab) => tab.witness.documentId === sourceDocumentId);
  const currentTarget = runtime.currentTarget();
  if (!snapshot || !snapshot.sourceRawDigest || !currentSource || !currentTarget || currentSource.witness.document !== source.witness.document || currentSource.witness.revision !== source.witness.revision || currentSource.witness.generation !== source.witness.generation || currentTarget.witness.document !== target.witness.document || currentTarget.witness.revision !== target.witness.revision || currentTarget.witness.generation !== target.witness.generation) return null;
  return Object.freeze({ source, sourceDigest: snapshot.sourceRawDigest, previewUrl: dataUrl(snapshot), target });
}

export async function approveLocalCopyReview(
  runtime: AgentOutputCoordinatorRuntime,
  review: LocalCopyReview,
  options: Readonly<{ readonly assertCurrent?: () => boolean }> = {},
): Promise<PlaceLinkedDocumentResult> {
  if (options.assertCurrent && !options.assertCurrent()) return Object.freeze({ code: 'source-stale' });
  const reviewToken = `local-review-${crypto.randomUUID().replace(/-/g, '')}`;
  const capability = issueHumanReviewedPlaceLinkedDocumentCapability({ source: { digest: review.sourceDigest, kind: 'open-tab', reviewToken, witness: review.source.witness }, target: review.target.witness });
  if (!capability) return Object.freeze({ code: 'source-stale' });
  return executePlaceLinkedDocument(capability, {
    readSource: () => runtime.openTabs().find((tab) => tab.witness.documentId === review.source.witness.documentId)?.witness ?? null,
    readTarget: () => runtime.currentTarget()?.witness ?? null,
    execute: async (request) => {
      if (options.assertCurrent && !options.assertCurrent()) return { publication: 'not-published', reason: 'stale' };
      const result = await runtime.actions.placeDocumentCompositeCopy({ assertCurrent: options.assertCurrent, expectedSourceDocument: request.sourceWitness.document, expectedSourceRevision: request.sourceWitness.revision, expectedTargetDocument: request.targetWitness.document, expectedTargetRevision: request.targetWitness.revision, expectedTargetGeneration: request.targetWitness.generation, layerName: 'Embedded Copy' });
      if (result.status === 'uncertain' || result.status === 'unavailable' || result.status === 'failed') throw new Error('copy-publication-uncertain');
      if (result.status !== 'placed') return { publication: 'not-published', reason: result.status };
      const witness = result.publicationWitness;
      // `commitCompletedDocumentResourceCommand` publishes an immutable new
      // document object.  Treating the pre-commit object as the post-commit
      // witness rejected every genuine publication and tempted callers to
      // reconstruct evidence from eventually-consistent tab mirrors.
      if (witness.targetAfter === request.targetWitness.document
        || witness.targetAfter.id !== request.targetWitness.documentId
        || witness.targetAfter.revision !== request.targetWitness.revision + 1
        || witness.documentId !== request.targetWitness.documentId
        || witness.revisionBefore !== request.targetWitness.revision
        || witness.revisionAfter !== request.targetWitness.revision + 1
        || witness.generationBefore !== request.targetWitness.generation
        || witness.generationAfter !== request.targetWitness.generation + 1) throw new Error('copy-witness-invalid');
      return { publication: 'published', sourceDigest: result.sourceDigest, targetAfter: { document: witness.targetAfter, documentId: witness.documentId, revision: witness.revisionAfter, generation: witness.generationAfter }, history: { documentId: witness.documentId, revisionBefore: witness.revisionBefore, revisionAfter: witness.revisionAfter, generationBefore: witness.generationBefore, generationAfter: witness.generationAfter, historyEntryId: witness.historyEntryId } };
    },
  });
}
