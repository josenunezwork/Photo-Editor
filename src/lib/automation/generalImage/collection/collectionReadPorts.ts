/**
 * Checked collection history pixels. These issued objects prove the exact local
 * bytes and metadata that were read; execution and delivery grants remain
 * separate. Any changed lifecycle, member revision or retained-byte identity
 * invalidates the read. See ADR 0094.
 */
import { sha256Blob } from '@/lib/automation/core/digest';
import { parseStoredCollectionPreparation } from './collectionPreparationStorage';
import { checkCollectionPreviewPng, checkCollectionResultPng, checkCollectionSourcePng } from './collectionPixelCodec';
import { parseGeneralImageCollectionRepairTrace } from './collectionRepairProtocol';
import { getGeneralImageCollectionCanaryMemberId, parseGeneralImageCollectionItemResultReceipt, parseGeneralImageCollectionManifest,
  parseGeneralImageCollectionReceipt,
  verifyGeneralImageCollectionResultIdentity } from './collectionProtocol';
import { readCollectionSpool, sameCollectionFence } from './collectionStoredRecords';
import type { CollectionStoreInternals, CollectionStoreState } from './collectionStoreInternals';
import type { GeneralImageCollectionCanaryPreviewToken, GeneralImageCollectionCheckedResult,
  GeneralImageCollectionCheckedSource, GeneralImageCollectionFence } from './collectionStoreTypes';

type ReadInput = Readonly<{ fence: GeneralImageCollectionFence; memberId: string; expectedRevision: number }>;
type ReadKind = 'source' | 'result' | 'canary';
interface Issuance { readonly input: ReadInput; readonly metadata: string; readonly tokenMetadata: string }

function freezeData<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    if (!(value instanceof Blob)) for (const child of Object.values(value)) freezeData(child);
    Object.freeze(value);
  }
  return value;
}
function readInput(input: ReadInput): ReadInput {
  return freezeData({ fence: { ...input.fence }, memberId: input.memberId, expectedRevision: input.expectedRevision });
}
function capture(state: CollectionStoreState, input: ReadInput, kind: ReadKind) {
  if (!sameCollectionFence(state.header.fence, input.fence)) return null;
  const manifest = parseGeneralImageCollectionManifest(state.header.manifest);
  const parent = state.header.parentReceipt === null ? null : parseGeneralImageCollectionReceipt(state.header.parentReceipt);
  if (kind !== 'source' && manifest?.canaryPolicy.kind === 'sample-trial'
    && (state.header.selection?.status !== 'selected' || parent?.selection?.state !== 'selected'
      || state.header.selection.selectionId !== parent.selection.settlement.selectionId)) return null;
  const canaryMemberId = manifest ? getGeneralImageCollectionCanaryMemberId(manifest, parent ?? undefined) : null;
  const item = state.items.find(entry => entry.memberId === input.memberId);
  const member = manifest?.members.find(entry => entry.memberId === input.memberId);
  if (!manifest || !item || member?.kind !== 'image' || item.revision !== input.expectedRevision || item.index !== member.index) return null;
  const spool = readCollectionSpool(state.rows, state.header, member.memberId);
  const terminal = item.terminal === null ? null : parseGeneralImageCollectionItemResultReceipt(item.terminal);
  const result = terminal?.result ?? null;
  if (kind !== 'source' && (item.executionState !== 'ready' || !terminal || terminal.outcome !== 'ready' || !result
    || terminal.taskId !== item.taskId || result.attemptId !== item.attemptId || result.memberId !== member.memberId
    || result.manifestDigest !== state.header.manifestDigest || terminal.ledgerId !== state.header.parentReceipt?.ledgerId
    || terminal.ledgerRevision > state.header.ledgerRevision || !spool.resultPng)) return null;
  if (kind !== 'source' && result?.preparation && (result.preparation.sourceSha256 !== member.source.sourcePixelDigest
    || result.preparation.protectionDigest !== null)) return null;
  const repair = item.repair === undefined ? undefined : parseGeneralImageCollectionRepairTrace(item.repair);
  if (kind !== 'source' && (result?.repair !== undefined || item.repair !== undefined)) {
    const admission = item.admission;
    if (!result?.repair || repair?.phase !== 'repair-executed' || !terminal || terminal.repair !== undefined
      || !canaryMemberId || canaryMemberId !== parent?.canaryMemberId || canaryMemberId === member.memberId
      || JSON.stringify(repair.variant) !== JSON.stringify(result.repair)
      || result.candidatePixelDigest === result.repair.negative.candidatePixelDigest
      || result.repair.proposalReceipt.taskId !== item.taskId || result.repair.deadlineAt !== item.deadlineAt
      || !admission || admission.deadlineAt !== item.deadlineAt || admission.taskId !== item.taskId
      || admission.attemptId !== result.attemptId || admission.executionEpoch !== result.executionEpoch
      || admission.admissionId !== terminal.collectionBinding.admissionId || admission.ledgerId !== terminal.ledgerId) return null;
  }
  if (kind === 'source' && (!spool.sourcePng || !item.sourcePngDigest)) return null;
  if (kind === 'canary' && (canaryMemberId !== member.memberId || canaryMemberId !== parent?.canaryMemberId || !spool.sourcePng || !item.sourcePngDigest)) return null;
  const preparation = item.preparation === undefined ? undefined : parseStoredCollectionPreparation(item.preparation, manifest, member);
  if (kind === 'canary' && (item.preparation !== undefined && !preparation
    || JSON.stringify(preparation ?? null) !== JSON.stringify(result?.preparation ?? null)
    || (manifest.method.definition.schema === 'general-image-method-v3' || manifest.method.definition.schema === 'general-image-method-v4') && (!preparation || !spool.overlayPng || !item.overlayPngDigest))) return null;
  // Only the member's retained identities participate: unrelated progress does
  // not invalidate an immutable accepted result from an earlier execution epoch.
  const metadata = JSON.stringify({ fence: state.header.fence, manifestDigest: state.header.manifestDigest, member,
    ...(manifest.sharedReference ? { sharedReference: manifest.sharedReference, referenceSetDigest: result?.referenceSetDigest } : {}),
    revision: item.revision, ...(kind !== 'source' ? { terminal, state: item.executionState, taskId: item.taskId, attemptId: item.attemptId,
      hasResult: !!spool.resultPng, ...(result?.repair ? { repair, deadlineAt: item.deadlineAt, admission: item.admission,
        canaryMemberId, ...(manifest.canaryPolicy.kind === 'sample-trial' ? { selection: parent?.selection, localSelection: state.header.selection } : {}) } : {}) } : {}),
    ...(kind !== 'result' ? { sourcePngDigest: item.sourcePngDigest, hasSource: !!spool.sourcePng } : {}),
    ...(kind === 'canary' ? { canaryMemberId, ...(manifest.canaryPolicy.kind === 'sample-trial' ? { selection: parent?.selection, localSelection: state.header.selection } : {}), preparation,
      overlayPngDigest: item.overlayPngDigest, hasOverlay: !!spool.overlayPng } : {}) });
  return { manifest, parent, member, result, preparation, spool, metadata, sourcePngDigest: item.sourcePngDigest, overlayPngDigest: item.overlayPngDigest };
}
function tokenMetadata(token: GeneralImageCollectionCheckedSource | GeneralImageCollectionCheckedResult): string {
  return JSON.stringify({ fence: token.fence, memberId: token.memberId, revision: token.revision,
    ...('identity' in token ? { identity: token.identity } : { sourceIdentity: token.sourceIdentity }),
    ...('preparation' in token ? { preparation: token.preparation } : {}) });
}

export function createCollectionReadPorts(ports: CollectionStoreInternals) {
  const sources = new WeakMap<GeneralImageCollectionCheckedSource, Issuance>();
  const results = new WeakMap<GeneralImageCollectionCheckedResult, Issuance>();
  const canaries = new WeakMap<GeneralImageCollectionCanaryPreviewToken, Issuance>();
  async function unchanged(input: ReadInput, metadata: string, kind: ReadKind): Promise<boolean> {
    const current = capture(await ports.load(input.fence), input, kind);
    return current?.metadata === metadata && await ports.isCurrent(input.fence, input.memberId, input.expectedRevision);
  }
  async function current<T extends GeneralImageCollectionCheckedSource | GeneralImageCollectionCheckedResult>(token: T,
    issued: WeakMap<T, Issuance>, kind: ReadKind): Promise<boolean> {
    try {
      const record = issued.get(token);
      return !!record && tokenMetadata(token) === record.tokenMetadata && await unchanged(record.input, record.metadata, kind);
    } catch { return false; }
  }
  function issue<T extends GeneralImageCollectionCheckedSource | GeneralImageCollectionCheckedResult>(token: T,
    issued: WeakMap<T, Issuance>, input: ReadInput, metadata: string): T {
    freezeData(token);
    issued.set(token, { input, metadata, tokenMetadata: tokenMetadata(token) });
    return token;
  }
  async function readSource(value: ReadInput): Promise<GeneralImageCollectionCheckedSource | null> {
    try {
      const input = readInput(value); const state = capture(await ports.load(input.fence), input, 'source');
      if (!state?.spool.sourcePng) return null;
      const proof = await checkCollectionSourcePng(state.spool.sourcePng, state.member.source);
      if (proof.pngDigest !== state.sourcePngDigest || !await unchanged(input, state.metadata, 'source')) return null;
      return issue({ fence: input.fence, memberId: input.memberId, revision: input.expectedRevision,
        sourceIdentity: state.member.source, png: proof.png }, sources, input, state.metadata);
    } catch { return null; }
  }
  async function readResult(value: ReadInput): Promise<GeneralImageCollectionCheckedResult | null> {
    try {
      const input = readInput(value); const state = capture(await ports.load(input.fence), input, 'result');
      if (!state?.result || !state.spool.resultPng || !await verifyGeneralImageCollectionResultIdentity(state.result, state.manifest, state.parent ?? undefined)) return null;
      const proof = await checkCollectionResultPng(state.spool.resultPng, state.result, state.member.source);
      if (!await unchanged(input, state.metadata, 'result')) return null;
      return issue({ fence: input.fence, memberId: input.memberId, revision: input.expectedRevision,
        identity: state.result, png: proof.png }, results, input, state.metadata);
    } catch { return null; }
  }
  async function readCanary(value: ReadInput): Promise<GeneralImageCollectionCanaryPreviewToken | null> {
    try {
      const input = readInput(value); const state = capture(await ports.load(input.fence), input, 'canary');
      if (!state?.result || !state.spool.resultPng || !state.spool.sourcePng
        || !await verifyGeneralImageCollectionResultIdentity(state.result, state.manifest, state.parent ?? undefined)) return null;
      const source = await checkCollectionSourcePng(state.spool.sourcePng, state.member.source);
      const result = await checkCollectionResultPng(state.spool.resultPng, state.result, state.member.source);
      const overlay = await checkCollectionPreviewPng(state.spool.overlayPng);
      if (source.pngDigest !== state.sourcePngDigest || (overlay ? await sha256Blob(overlay) !== state.overlayPngDigest : state.overlayPngDigest !== null)
        || !await unchanged(input, state.metadata, 'canary')) return null;
      const token: GeneralImageCollectionCanaryPreviewToken = { fence: input.fence, memberId: input.memberId, revision: input.expectedRevision,
        identity: state.result, png: result.png, source: source.png, result: result.png, overlay,
        ...(state.preparation ? { preparation: state.preparation } : {}) };
      issue(token, canaries, input, state.metadata);
      // Delivery accepts the checked-result subtype, with its own result-only
      // currentness fingerprint rather than a weaker second token.
      const resultState = capture(await ports.load(input.fence), input, 'result');
      if (!resultState || !await unchanged(input, state.metadata, 'canary')) return null;
      issue(token, results, input, resultState.metadata);
      return token;
    } catch { return null; }
  }
  function isIssuedResult(result: GeneralImageCollectionCheckedResult): boolean {
    try { const record = results.get(result); return !!record && tokenMetadata(result) === record.tokenMetadata; } catch { return false; }
  }
  return Object.freeze({ readSource, readResult, readCanary, isIssuedResult,
    isSourceCurrent: (source: GeneralImageCollectionCheckedSource) => current(source, sources, 'source'),
    isResultCurrent: (result: GeneralImageCollectionCheckedResult) => current(result, results, 'result'),
    isCanaryCurrent: (token: GeneralImageCollectionCanaryPreviewToken) => current(token, canaries, 'canary') });
}
