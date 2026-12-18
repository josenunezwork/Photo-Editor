/** Made-up rows for the record tests. No real ids, digests or photos. */
import type { RecordEventV1 } from './recordEvents';
import type { ResultBasisV1 } from './resultBasis';
import type { ResultEvidenceV1 } from './resultEvidence';
import type { VerifierResultV1 } from './verifierResult';

export const H = (c: string): string => c.repeat(64);
export const PROJECT = { projectId: 'project-1', projectCreatedAt: 1_700_000_000_000 } as const;
export const INSTALL = 'c'.repeat(32);

export const testBasis = (): ResultBasisV1 => ({
  v: 1,
  place: { ...PROJECT, refId: 'ref-1', replacementEpoch: 0 },
  parts: {
    source: {
      head: { headTileDocumentId: 'tile-1', revisionAtAdd: 3, versionCount: 2 },
      decoder: 'library-snapshot-composite-v1', sourceRasterDigest: H('1'), fileDigest: null, fileByteLength: null, width: 1200, height: 800,
    },
    look: { lookMethodId: 'look-1', lookContentDigest: H('3'), invocationDigest: H('4') },
    override: null,
    fixes: [],
    setInputs: { photoSetDigest: null, markSetDigest: null, setSummaryDigest: null },
    code: { implementationDigest: H('9'), catalogDigest: H('a') },
  },
});

export const testVerifier = (overrides: Partial<VerifierResultV1> = {}): VerifierResultV1 => ({
  id: 'tone-clipping', revision: '1', digest: null, role: 'check', required: true, status: 'pass', value: 0.01, unit: 'fraction',
  limit: { min: null, max: 0.02 }, measuredAt: 'full-size', source: 'measured', reason: null, ...overrides,
});

export const testEvidence = (overrides: Partial<ResultEvidenceV1> = {}): ResultEvidenceV1 => ({
  v: 1, ...PROJECT, refId: 'ref-1', resultId: 'method:job-1:0', stage: 'draft', jobId: 'job-1', ordinal: 0,
  resultClass: 'computed', madeBy: 'device', replacementEpoch: 0, basis: testBasis(), basisDigest: H('b'), intentDigest: H('c'),
  sourceRasterDigest: H('1'), outputDigest: H('d'), maskDigest: null, subjectRoute: 'classical', runtimeKey: null, override: null,
  appliedFixes: [], actedSteps: [], verifiers: [testVerifier()], notChecked: [], catalogueDigest: H('e'), writtenAt: 5, ...overrides,
});

const base = { v: 1, ...PROJECT, seq: 1, at: 10, installId: INSTALL } as const;
const counter = { lookContentDigest: H('3'), codeDigest: H('9'), fixSetDigest: H('5') };

/** One valid example of every event type. */
export const EVENT_EXAMPLES: { readonly [T in RecordEventV1['type']]: Extract<RecordEventV1, { type: T }> } = {
  'run-started': { ...base, actor: 'person', refId: null, jobId: 'job-1', type: 'run-started', lookMethodId: 'look-1', lookContentDigest: H('3'), targetCount: 10, startedBy: 'person' },
  'run-ended': { ...base, actor: 'run', refId: null, jobId: 'job-1', type: 'run-ended', status: 'succeeded', finishedHidden: false },
  'result-looked': {
    ...base, actor: 'person', refId: 'ref-1', jobId: 'job-1', type: 'result-looked', resultId: 'method:job-1:0', outputDigest: H('d'), counter,
    backdrop: 'plain-light', sampled: true, view: 'full-size', shownMs: 2_500, verdict: 'ok', changedWhy: null, shownReasons: ['edge-halo'], policyDigest: null,
  },
  'result-set-aside': { ...base, actor: 'person', refId: 'ref-1', jobId: null, type: 'result-set-aside', resultId: 'r', outputDigest: null },
  'result-put-back': { ...base, actor: 'person', refId: 'ref-1', jobId: null, type: 'result-put-back', resultId: 'r' },
  'result-kept': {
    ...base, actor: 'person', refId: 'ref-1', jobId: 'job-1', type: 'result-kept', resultId: 'r', operationId: 'op-1', basisDigest: H('b'),
    intentDigest: H('c'), outputDigest: H('d'), resultClass: 'computed', appliedFixIds: ['fix-1'],
  },
  'result-undone': { ...base, actor: 'person', refId: 'ref-1', jobId: null, type: 'result-undone', resultId: 'r', operationId: 'op-1', cause: 'undo' },
  'found-later': { ...base, actor: 'run', refId: 'ref-1', jobId: null, type: 'found-later', resultId: 'r', outputDigest: null, how: 'fixed' },
  'choice-made': { ...base, actor: 'person', refId: 'ref-1', jobId: 'job-1', type: 'choice-made', ordinal: 0, reason: 'margin-text', outcome: 'margin-text-leave-out' },
  'fix-proposed': { ...base, actor: 'run', refId: null, jobId: null, type: 'fix-proposed', fixId: 'fix-1' },
  'fix-activated': { ...base, actor: 'person', refId: null, jobId: null, type: 'fix-activated', fixId: 'fix-1' },
  'fix-forgotten': { ...base, actor: 'person', refId: null, jobId: null, type: 'fix-forgotten', fixId: 'fix-1', putBack: 3 },
  'fix-lapsed': { ...base, actor: 'run', refId: null, jobId: null, type: 'fix-lapsed', fixId: 'fix-1', cause: 'reshoot' },
  'look-changed': { ...base, actor: 'person', refId: null, jobId: null, type: 'look-changed', lookMethodId: 'look-1', fromContentDigest: null, toContentDigest: H('3') },
  'look-scope-set': { ...base, actor: 'person', refId: null, jobId: null, type: 'look-scope-set', lookMethodId: 'look-1', predicate: { v: 1, backdrop: ['plain-light'], minSide: 800, maxSide: null } },
  'left-alone-decided': { ...base, actor: 'person', refId: null, jobId: null, type: 'left-alone-decided', lookMethodId: 'look-1', count: 4, decision: 'leave' },
  'autonomy-set': { ...base, actor: 'person', refId: null, jobId: null, type: 'autonomy-set', what: 'run-look-on-new-photos', folderDigest: H('f'), on: true },
  'draft-evicted': { ...base, actor: 'run', refId: 'ref-1', jobId: null, type: 'draft-evicted', resultId: 'r', outputDigest: H('d'), maskDigest: null, bytesFreed: 1024 },
  'draft-rebuilt': { ...base, actor: 'run', refId: 'ref-1', jobId: null, type: 'draft-rebuilt', resultId: 'r', same: true },
  'legacy-copied': { ...base, actor: 'import', refId: null, jobId: null, type: 'legacy-copied', from: 'fix-ledger', rows: 12 },
  sent: { ...base, actor: 'person', refId: 'ref-1', jobId: 'job-1', type: 'sent', approvalDigest: H('a'), sentTo: 'Image engine', whole: false, first: true },
  spent: { ...base, actor: 'person', refId: null, jobId: 'job-1', type: 'spent', approvalDigest: H('a'), settledMicros: 840_000, limitMicros: 2_000_000, photos: 12, ended: 'done' },
  exported: { ...base, actor: 'person', refId: 'ref-1', jobId: null, type: 'exported', receiptId: 'receipt-1', fileName: 'one.png', fileDigest: H('a'), fileByteLength: 10, contentKey: null },
  'export-finished': {
    ...base, actor: 'person', refId: null, jobId: null, type: 'export-finished', receiptId: 'receipt-1', destination: 'folder', outcome: 'completed',
    inProject: 2, asked: 1, written: 1, failed: 0, notReached: 0, leftOut: 1, unhashed: 0,
  },
};
