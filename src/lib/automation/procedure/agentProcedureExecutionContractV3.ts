import {
  freezeDto,
  readDenseDataArray,
  readExactDataRecord,
} from '@/lib/automation/agent/trust/agentAuthorityProfile';
import { canonicalStableJson } from '@/lib/automation/agent/agentProtocolJson';

export const AGENT_PROCEDURE_EXECUTION_CONTRACT_V3 =
  'agent-procedure-execution-contract-v3' as const;
export const AGENT_PROCEDURE_REVIEW_PLAN_V3 =
  'agent-procedure-review-plan-v3' as const;
export const AGENT_PROCEDURE_REVIEW_WITNESS_V3 =
  'agent-procedure-review-witness-v3' as const;

const DIGEST = /^[a-f0-9]{64}$/;
const ID = /^[A-Za-z][A-Za-z0-9._:-]{0,95}$/;
const EMPTY_RECEIPT_DIGEST = '0'.repeat(64);
const INVARIANT_KINDS = [
  'revision-pair',
  'native-commit',
  'numeric-postcondition',
] as const;
type InvariantKind = (typeof INVARIANT_KINDS)[number];
const CHECKED_LOCAL_INVARIANT_KINDS = [
  'opacity',
  'visibility',
  'effect-enabled',
] as const;
export type AgentProcedureCheckedLocalInvariantKindV3 =
  (typeof CHECKED_LOCAL_INVARIANT_KINDS)[number];
type BlockKind = 'root' | 'then' | 'else' | 'foreach-body';

export type AgentProcedureCursorFrameV3 =
  | Readonly<{ kind: 'block'; block: BlockKind; nodeId: string; index: number }>
  | Readonly<{
      kind: 'foreach';
      nodeId: string;
      iteration: number;
      role: string;
    }>;
export interface AgentProcedureCursorV3 {
  readonly version: typeof AGENT_PROCEDURE_EXECUTION_CONTRACT_V3;
  readonly sourceDigest: string;
  readonly executionDigest: string;
  readonly bindingDigest: string;
  readonly profileId: 'procedure-m';
  readonly frames: readonly AgentProcedureCursorFrameV3[];
  readonly revision: number;
  readonly milestone: number;
  readonly terminalRevision: number;
}
interface ReceiptBase {
  readonly nodeId: string;
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  readonly resultDigest: string;
  readonly priorReceiptDigest: string;
}
export type AgentProcedureReceiptV3 = Readonly<
  ReceiptBase &
    (
      | { kind: 'inspection'; bind: string; scopeDigest: string }
      | { kind: 'branch'; conditionDigest: string; selected: 'then' | 'else' }
      | {
          kind: 'mutation';
          targetRole: string;
          commandWitnessDigest: string;
          invariantKind: InvariantKind;
          invariantObservedDigest: string;
        }
      | {
          kind: 'assertion';
          parentCallId: string;
          inspectionDigest: string;
          conditionDigest: string;
          outcome: 'passed' | 'failed';
        }
    )
>;
export interface AgentProcedureCheckpointV3 {
  readonly cursor: AgentProcedureCursorV3;
  readonly receipts: readonly AgentProcedureReceiptV3[];
}
export interface AgentProcedureReviewPlanV3 {
  readonly version: typeof AGENT_PROCEDURE_REVIEW_PLAN_V3;
  readonly sourceDigest: string;
  readonly executionDigest: string;
  readonly bindingDigest: string;
  readonly profileId: 'procedure-m';
  readonly reviewPolicy:
    | 'after-every-mutation'
    | 'human-approved-checked-local-milestones';
  readonly maxUncheckedMutations: number;
  /** A local allowlist, derived from closed calls rather than source advice. */
  readonly checkedLocalInvariantKinds: readonly AgentProcedureCheckedLocalInvariantKindV3[];
  readonly invariantKinds: readonly InvariantKind[];
  readonly milestones: readonly Readonly<{
    nodeId: string;
    label: string;
    maxUncheckedMutations: number;
  }>[];
  readonly planDigest: string;
  readonly humanApproved: false;
}
export interface AgentProcedureReviewWitnessV3 {
  readonly version: typeof AGENT_PROCEDURE_REVIEW_WITNESS_V3;
  readonly reviewPlanDigest: string;
  readonly checkpointDigest: string;
  readonly cursorDigest: string;
  readonly documentRevision: number;
  readonly documentEpoch: number;
  readonly documentGeneration: number;
  readonly milestoneOrdinal: number;
  readonly milestoneNodeId: string;
  readonly previewDigest: string;
  readonly approvedAt: string;
}
export interface AgentProcedureCheckpointSemanticContextV3 {
  readonly revision: number;
  readonly expectedSourceDigest: string;
  readonly expectedExecutionDigest: string;
  readonly expectedBindingDigest: string;
  readonly expectedInitialReceiptDigest: string;
  readonly allowInitialCursor?: false | 'trusted-initial';
  readonly isCursorLegal: (
    cursor: AgentProcedureCursorV3,
  ) => boolean | Promise<boolean>;
  readonly isReceiptLegal: (
    receipt: AgentProcedureReceiptV3,
    cursor: AgentProcedureCursorV3,
  ) => boolean | Promise<boolean>;
}
export interface AgentProcedureReviewWitnessTrustedStateV3 {
  readonly humanApprovedReviewPlanDigest: string;
  readonly checkpointDigest: string;
  readonly cursorDigest: string;
  readonly documentRevision: number;
  readonly documentEpoch: number;
  readonly documentGeneration: number;
  readonly milestoneOrdinal: number;
  readonly milestoneNodeId: string;
  readonly previewDigest: string;
}
export type AgentProcedureReviewActivationCapabilityV3 = object;
export type AgentProcedureMilestoneExecutionPermitV3 = object;
interface ReviewActivationRecord {
  readonly owner: object;
  /** The compiled IR that was present while the human reviewed this plan. */
  readonly program: object;
  readonly witness: AgentProcedureReviewWitnessV3;
  readonly trusted: AgentProcedureReviewWitnessTrustedStateV3;
}
const reviewActivations = new WeakMap<object, ReviewActivationRecord>();
const milestoneExecutionPermits = new WeakMap<object, Readonly<{
  program: object;
  sourceDigest: string;
  executionDigest: string;
  bindingDigest: string;
  planDigest: string;
  maxUncheckedMutations: number;
}>>();

function natural(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function digest(value: unknown): value is string {
  return typeof value === 'string' && DIGEST.test(value);
}
function identifier(value: unknown): value is string {
  return typeof value === 'string' && ID.test(value);
}
function block(value: unknown): value is BlockKind {
  return (
    value === 'root' ||
    value === 'then' ||
    value === 'else' ||
    value === 'foreach-body'
  );
}
function invariant(value: unknown): value is InvariantKind {
  return (
    typeof value === 'string' &&
    (INVARIANT_KINDS as readonly string[]).includes(value)
  );
}

export function parseAgentProcedureCursorV3(
  value: unknown,
): AgentProcedureCursorV3 | null {
  const raw = readExactDataRecord(value, [
    'version',
    'sourceDigest',
    'executionDigest',
    'bindingDigest',
    'profileId',
    'frames',
    'revision',
    'milestone',
    'terminalRevision',
  ]);
  if (
    !raw ||
    raw.version !== AGENT_PROCEDURE_EXECUTION_CONTRACT_V3 ||
    !digest(raw.sourceDigest) ||
    !digest(raw.executionDigest) ||
    !digest(raw.bindingDigest) ||
    raw.profileId !== 'procedure-m' ||
    !natural(raw.revision) ||
    !natural(raw.milestone) ||
    !natural(raw.terminalRevision) ||
    raw.terminalRevision !== raw.revision
  )
    return null;
  const inputFrames = readDenseDataArray(raw.frames, 64);
  if (!inputFrames || inputFrames.length === 0) return null;
  const frames: AgentProcedureCursorFrameV3[] = [];
  for (const input of inputFrames) {
    const blockFrame = readExactDataRecord(input, [
      'kind',
      'block',
      'nodeId',
      'index',
    ]);
    if (blockFrame) {
      if (
        blockFrame.kind !== 'block' ||
        !block(blockFrame.block) ||
        !identifier(blockFrame.nodeId) ||
        !natural(blockFrame.index)
      )
        return null;
      frames.push({
        kind: 'block',
        block: blockFrame.block,
        nodeId: blockFrame.nodeId,
        index: blockFrame.index,
      });
      continue;
    }
    const foreachFrame = readExactDataRecord(input, [
      'kind',
      'nodeId',
      'iteration',
      'role',
    ]);
    if (
      !foreachFrame ||
      foreachFrame.kind !== 'foreach' ||
      !identifier(foreachFrame.nodeId) ||
      !natural(foreachFrame.iteration) ||
      !identifier(foreachFrame.role)
    )
      return null;
    frames.push({
      kind: 'foreach',
      nodeId: foreachFrame.nodeId,
      iteration: foreachFrame.iteration,
      role: foreachFrame.role,
    });
  }
  return freezeDto({
    version: AGENT_PROCEDURE_EXECUTION_CONTRACT_V3,
    sourceDigest: raw.sourceDigest,
    executionDigest: raw.executionDigest,
    bindingDigest: raw.bindingDigest,
    profileId: 'procedure-m',
    frames,
    revision: raw.revision,
    milestone: raw.milestone,
    terminalRevision: raw.terminalRevision,
  });
}

function parseReceipt(value: unknown): AgentProcedureReceiptV3 | null {
  const inspection = readExactDataRecord(value, [
    'kind',
    'nodeId',
    'revisionBefore',
    'revisionAfter',
    'resultDigest',
    'priorReceiptDigest',
    'bind',
    'scopeDigest',
  ]);
  if (inspection) {
    if (
      inspection.kind !== 'inspection' ||
      !identifier(inspection.nodeId) ||
      !natural(inspection.revisionBefore) ||
      inspection.revisionAfter !== inspection.revisionBefore ||
      !digest(inspection.resultDigest) ||
      !digest(inspection.priorReceiptDigest) ||
      !identifier(inspection.bind) ||
      !digest(inspection.scopeDigest)
    )
      return null;
    return freezeDto({
      kind: 'inspection',
      nodeId: inspection.nodeId,
      revisionBefore: inspection.revisionBefore,
      revisionAfter: inspection.revisionAfter,
      resultDigest: inspection.resultDigest,
      priorReceiptDigest: inspection.priorReceiptDigest,
      bind: inspection.bind,
      scopeDigest: inspection.scopeDigest,
    });
  }
  const branch = readExactDataRecord(value, [
    'kind',
    'nodeId',
    'revisionBefore',
    'revisionAfter',
    'resultDigest',
    'priorReceiptDigest',
    'conditionDigest',
    'selected',
  ]);
  if (branch) {
    if (
      branch.kind !== 'branch' ||
      !identifier(branch.nodeId) ||
      !natural(branch.revisionBefore) ||
      branch.revisionAfter !== branch.revisionBefore ||
      !digest(branch.resultDigest) ||
      !digest(branch.priorReceiptDigest) ||
      !digest(branch.conditionDigest) ||
      (branch.selected !== 'then' && branch.selected !== 'else')
    )
      return null;
    return freezeDto({
      kind: 'branch',
      nodeId: branch.nodeId,
      revisionBefore: branch.revisionBefore,
      revisionAfter: branch.revisionAfter,
      resultDigest: branch.resultDigest,
      priorReceiptDigest: branch.priorReceiptDigest,
      conditionDigest: branch.conditionDigest,
      selected: branch.selected,
    });
  }
  const mutation = readExactDataRecord(value, [
    'kind',
    'nodeId',
    'revisionBefore',
    'revisionAfter',
    'resultDigest',
    'priorReceiptDigest',
    'targetRole',
    'commandWitnessDigest',
    'invariantKind',
    'invariantObservedDigest',
  ]);
  if (mutation) {
    if (
      mutation.kind !== 'mutation' ||
      !identifier(mutation.nodeId) ||
      !natural(mutation.revisionBefore) ||
      mutation.revisionAfter !== mutation.revisionBefore + 1 ||
      !digest(mutation.resultDigest) ||
      !digest(mutation.priorReceiptDigest) ||
      !identifier(mutation.targetRole) ||
      !digest(mutation.commandWitnessDigest) ||
      !invariant(mutation.invariantKind) ||
      !digest(mutation.invariantObservedDigest)
    )
      return null;
    return freezeDto({
      kind: 'mutation',
      nodeId: mutation.nodeId,
      revisionBefore: mutation.revisionBefore,
      revisionAfter: mutation.revisionAfter,
      resultDigest: mutation.resultDigest,
      priorReceiptDigest: mutation.priorReceiptDigest,
      targetRole: mutation.targetRole,
      commandWitnessDigest: mutation.commandWitnessDigest,
      invariantKind: mutation.invariantKind,
      invariantObservedDigest: mutation.invariantObservedDigest,
    });
  }
  const assertion = readExactDataRecord(value, [
    'kind',
    'nodeId',
    'revisionBefore',
    'revisionAfter',
    'resultDigest',
    'priorReceiptDigest',
    'parentCallId',
    'inspectionDigest',
    'conditionDigest',
    'outcome',
  ]);
  if (
    !assertion ||
    assertion.kind !== 'assertion' ||
    !identifier(assertion.nodeId) ||
    !natural(assertion.revisionBefore) ||
    assertion.revisionAfter !== assertion.revisionBefore ||
    !digest(assertion.resultDigest) ||
    !digest(assertion.priorReceiptDigest) ||
    !identifier(assertion.parentCallId) ||
    !digest(assertion.inspectionDigest) ||
    !digest(assertion.conditionDigest) ||
    (assertion.outcome !== 'passed' && assertion.outcome !== 'failed')
  )
    return null;
  return freezeDto({
    kind: 'assertion',
    nodeId: assertion.nodeId,
    revisionBefore: assertion.revisionBefore,
    revisionAfter: assertion.revisionAfter,
    resultDigest: assertion.resultDigest,
    priorReceiptDigest: assertion.priorReceiptDigest,
    parentCallId: assertion.parentCallId,
    inspectionDigest: assertion.inspectionDigest,
    conditionDigest: assertion.conditionDigest,
    outcome: assertion.outcome,
  });
}

export function parseAgentProcedureCheckpointV3(
  value: unknown,
): AgentProcedureCheckpointV3 | null {
  const raw = readExactDataRecord(value, ['cursor', 'receipts']);
  if (!raw) return null;
  const parsedCursor = parseAgentProcedureCursorV3(raw.cursor);
  const receiptValues = readDenseDataArray(raw.receipts, 16);
  if (!parsedCursor || !receiptValues) return null;
  const receipts: AgentProcedureReceiptV3[] = [];
  for (const value of receiptValues) {
    const parsed = parseReceipt(value);
    if (!parsed) return null;
    receipts.push(parsed);
  }
  return freezeDto({ cursor: parsedCursor, receipts });
}

function receiptDigestDto(
  receipt: AgentProcedureReceiptV3,
): Record<string, unknown> {
  const { resultDigest: _resultDigest, ...content } = receipt;
  return { domain: 'gimpshop/agent-procedure-receipt/v3', ...content };
}
export async function digestAgentProcedureReceiptV3(
  receipt: Omit<AgentProcedureReceiptV3, 'resultDigest'>,
): Promise<string> {
  return digestAgentProcedureV3Domain(
    receiptDigestDto({
      ...receipt,
      resultDigest: EMPTY_RECEIPT_DIGEST,
    } as AgentProcedureReceiptV3),
    'receipt',
  );
}

export async function validateAgentProcedureCheckpointV3(
  checkpoint: AgentProcedureCheckpointV3,
  context: AgentProcedureCheckpointSemanticContextV3,
): Promise<boolean> {
  if (
    !natural(context.revision) ||
    !digest(context.expectedSourceDigest) ||
    !digest(context.expectedExecutionDigest) ||
    !digest(context.expectedBindingDigest) ||
    !digest(context.expectedInitialReceiptDigest) ||
    checkpoint.cursor.sourceDigest !== context.expectedSourceDigest ||
    checkpoint.cursor.executionDigest !== context.expectedExecutionDigest ||
    checkpoint.cursor.bindingDigest !== context.expectedBindingDigest ||
    checkpoint.cursor.revision !== context.revision ||
    checkpoint.cursor.terminalRevision !== context.revision ||
    !(await context.isCursorLegal(checkpoint.cursor))
  )
    return false;
  if (checkpoint.receipts.length === 0)
    return context.allowInitialCursor === 'trusted-initial';
  let revision = checkpoint.receipts[0]!.revisionBefore;
  let prior = context.expectedInitialReceiptDigest;
  const receiptDigests = new Set<string>();
  for (const receipt of checkpoint.receipts) {
    if (
      receiptDigests.has(receipt.resultDigest) ||
      receipt.priorReceiptDigest !== prior ||
      receipt.revisionBefore !== revision ||
      receipt.resultDigest !== (await digestAgentProcedureReceiptV3(receipt)) ||
      !(await context.isReceiptLegal(receipt, checkpoint.cursor))
    )
      return false;
    receiptDigests.add(receipt.resultDigest);
    prior = receipt.resultDigest;
    revision = receipt.revisionAfter;
  }
  return revision === checkpoint.cursor.revision;
}

function reviewPlanDto(
  plan: Omit<AgentProcedureReviewPlanV3, 'planDigest'>,
): Record<string, unknown> {
  return {
    domain: 'gimpshop/agent-procedure-review-plan/v3',
    version: plan.version,
    sourceDigest: plan.sourceDigest,
    executionDigest: plan.executionDigest,
    bindingDigest: plan.bindingDigest,
    profileId: plan.profileId,
    reviewPolicy: plan.reviewPolicy,
    maxUncheckedMutations: plan.maxUncheckedMutations,
    checkedLocalInvariantKinds: plan.checkedLocalInvariantKinds,
    invariantKinds: plan.invariantKinds,
    milestones: plan.milestones,
    humanApproved: plan.humanApproved,
  };
}
export async function digestAgentProcedureReviewPlanV3(
  plan: Omit<AgentProcedureReviewPlanV3, 'planDigest'>,
): Promise<string> {
  return digestAgentProcedureV3Domain(reviewPlanDto(plan), 'review-plan');
}
export function parseAgentProcedureReviewPlanV3(
  value: unknown,
): AgentProcedureReviewPlanV3 | null {
  const raw = readExactDataRecord(value, [
    'version',
    'sourceDigest',
    'executionDigest',
    'bindingDigest',
    'profileId',
    'reviewPolicy',
    'maxUncheckedMutations',
    'checkedLocalInvariantKinds',
    'invariantKinds',
    'milestones',
    'planDigest',
    'humanApproved',
  ]);
  if (
    !raw ||
    raw.version !== AGENT_PROCEDURE_REVIEW_PLAN_V3 ||
    !digest(raw.sourceDigest) ||
    !digest(raw.executionDigest) ||
    !digest(raw.bindingDigest) ||
    raw.profileId !== 'procedure-m' ||
    (raw.reviewPolicy !== 'after-every-mutation' &&
      raw.reviewPolicy !== 'human-approved-checked-local-milestones') ||
    !natural(raw.maxUncheckedMutations) ||
    raw.maxUncheckedMutations > 4 ||
    !digest(raw.planDigest) ||
    raw.humanApproved !== false
  )
    return null;
  const inputKinds = readDenseDataArray(raw.invariantKinds, 3);
  const inputCheckedLocalKinds = readDenseDataArray(
    raw.checkedLocalInvariantKinds,
    3,
  );
  const inputMilestones = readDenseDataArray(raw.milestones, 16);
  if (
    !inputKinds ||
    inputKinds.length === 0 ||
    !inputCheckedLocalKinds ||
    !inputMilestones ||
    inputMilestones.length === 0
  )
    return null;
  const invariantKinds: InvariantKind[] = [];
  for (const kind of inputKinds) {
    if (!invariant(kind)) return null;
    invariantKinds.push(kind);
  }
  const checkedLocalInvariantKinds: AgentProcedureCheckedLocalInvariantKindV3[] = [];
  for (const kind of inputCheckedLocalKinds) {
    if (
      typeof kind !== 'string' ||
      !(CHECKED_LOCAL_INVARIANT_KINDS as readonly string[]).includes(kind) ||
      checkedLocalInvariantKinds.includes(
        kind as AgentProcedureCheckedLocalInvariantKindV3,
      )
    )
      return null;
    checkedLocalInvariantKinds.push(
      kind as AgentProcedureCheckedLocalInvariantKindV3,
    );
  }
  if (
    raw.reviewPolicy === 'after-every-mutation' &&
    (raw.maxUncheckedMutations !== 1 || checkedLocalInvariantKinds.length !== 0)
  )
    return null;
  if (
    raw.reviewPolicy === 'human-approved-checked-local-milestones' &&
    (raw.maxUncheckedMutations < 1 || checkedLocalInvariantKinds.length === 0)
  )
    return null;
  const milestones: {
    nodeId: string;
    label: string;
    maxUncheckedMutations: number;
  }[] = [];
  for (const value of inputMilestones) {
    const milestone = readExactDataRecord(value, [
      'nodeId',
      'label',
      'maxUncheckedMutations',
    ]);
    if (
      !milestone ||
      !identifier(milestone.nodeId) ||
      typeof milestone.label !== 'string' ||
      milestone.label.length === 0 ||
      milestone.label.length > 160 ||
      !natural(milestone.maxUncheckedMutations) ||
      milestone.maxUncheckedMutations > 4
    )
      return null;
    milestones.push({
      nodeId: milestone.nodeId,
      label: milestone.label,
      maxUncheckedMutations: milestone.maxUncheckedMutations,
    });
  }
  return freezeDto({
    version: AGENT_PROCEDURE_REVIEW_PLAN_V3,
    sourceDigest: raw.sourceDigest,
    executionDigest: raw.executionDigest,
    bindingDigest: raw.bindingDigest,
    profileId: 'procedure-m',
    reviewPolicy: raw.reviewPolicy,
    maxUncheckedMutations: raw.maxUncheckedMutations,
    checkedLocalInvariantKinds,
    invariantKinds,
    milestones,
    planDigest: raw.planDigest,
    humanApproved: false,
  });
}
export async function verifyAgentProcedureReviewPlanV3(
  plan: AgentProcedureReviewPlanV3,
): Promise<boolean> {
  return (
    plan.planDigest ===
    (await digestAgentProcedureReviewPlanV3({
      ...plan,
      reviewPolicy: plan.reviewPolicy,
      checkedLocalInvariantKinds: plan.checkedLocalInvariantKinds,
      invariantKinds: plan.invariantKinds,
      milestones: plan.milestones,
      humanApproved: false,
    }))
  );
}
function canonicalUtcIso(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  )
    return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
}
export function parseAgentProcedureReviewWitnessV3(
  value: unknown,
): AgentProcedureReviewWitnessV3 | null {
  const raw = readExactDataRecord(value, [
    'version',
    'reviewPlanDigest',
    'checkpointDigest',
    'cursorDigest',
    'documentRevision',
    'documentEpoch',
    'documentGeneration',
    'milestoneOrdinal',
    'milestoneNodeId',
    'previewDigest',
    'approvedAt',
  ]);
  if (
    !raw ||
    raw.version !== AGENT_PROCEDURE_REVIEW_WITNESS_V3 ||
    !digest(raw.reviewPlanDigest) ||
    !digest(raw.checkpointDigest) ||
    !digest(raw.cursorDigest) ||
    !natural(raw.documentRevision) ||
    !natural(raw.documentEpoch) ||
    !natural(raw.documentGeneration) ||
    !natural(raw.milestoneOrdinal) ||
    !identifier(raw.milestoneNodeId) ||
    !digest(raw.previewDigest) ||
    !canonicalUtcIso(raw.approvedAt)
  )
    return null;
  return freezeDto({
    version: AGENT_PROCEDURE_REVIEW_WITNESS_V3,
    reviewPlanDigest: raw.reviewPlanDigest,
    checkpointDigest: raw.checkpointDigest,
    cursorDigest: raw.cursorDigest,
    documentRevision: raw.documentRevision,
    documentEpoch: raw.documentEpoch,
    documentGeneration: raw.documentGeneration,
    milestoneOrdinal: raw.milestoneOrdinal,
    milestoneNodeId: raw.milestoneNodeId,
    previewDigest: raw.previewDigest,
    approvedAt: raw.approvedAt,
  });
}
export function verifyAgentProcedureReviewWitnessV3(
  witness: AgentProcedureReviewWitnessV3,
  trusted: AgentProcedureReviewWitnessTrustedStateV3,
): boolean {
  return (
    digest(trusted.humanApprovedReviewPlanDigest) &&
    witness.reviewPlanDigest === trusted.humanApprovedReviewPlanDigest &&
    witness.checkpointDigest === trusted.checkpointDigest &&
    witness.cursorDigest === trusted.cursorDigest &&
    witness.documentRevision === trusted.documentRevision &&
    witness.documentEpoch === trusted.documentEpoch &&
    witness.documentGeneration === trusted.documentGeneration &&
    witness.milestoneOrdinal === trusted.milestoneOrdinal &&
    witness.milestoneNodeId === trusted.milestoneNodeId &&
    witness.previewDigest === trusted.previewDigest
  );
}
export async function mintAgentProcedureReviewActivationV3(
  owner: object,
  plan: AgentProcedureReviewPlanV3,
  witness: AgentProcedureReviewWitnessV3,
  trusted: AgentProcedureReviewWitnessTrustedStateV3,
  program: object,
): Promise<AgentProcedureReviewActivationCapabilityV3 | null> {
  if (
    !(await verifyAgentProcedureReviewPlanV3(plan)) ||
    !verifyAgentProcedureReviewWitnessV3(witness, trusted) ||
    plan.planDigest !== witness.reviewPlanDigest
  )
    return null;
  const capability = Object.freeze({});
  reviewActivations.set(capability, { owner, witness, trusted, program });
  return capability;
}
export function consumeAgentProcedureReviewActivationV3(
  capability: AgentProcedureReviewActivationCapabilityV3,
  owner: object,
  trusted: AgentProcedureReviewWitnessTrustedStateV3,
): boolean {
  const activation = reviewActivations.get(capability);
  reviewActivations.delete(capability);
  return Boolean(
    activation &&
    activation.owner === owner &&
    activation.trusted === trusted &&
    verifyAgentProcedureReviewWitnessV3(activation.witness, trusted),
  );
}
/**
 * The only bridge from a one-use human review activation to a multi-edit
 * interpreter span. A source document or plan digest alone cannot mint this.
 */
export async function consumeAgentProcedureMilestoneExecutionPermitV3(
  capability: AgentProcedureReviewActivationCapabilityV3,
  owner: object,
  trusted: AgentProcedureReviewWitnessTrustedStateV3,
  plan: AgentProcedureReviewPlanV3,
  program: object,
): Promise<AgentProcedureMilestoneExecutionPermitV3 | null> {
  // This is a one-use elevation attempt. Burn the activation before awaits or
  // validation so a wrong IR/owner/trusted tuple cannot be retried.
  const activation = reviewActivations.get(capability);
  reviewActivations.delete(capability);
  if (
    !activation ||
    activation.owner !== owner ||
    activation.trusted !== trusted ||
    activation.program !== program ||
    !(await verifyAgentProcedureReviewPlanV3(plan)) ||
    plan.planDigest !== trusted.humanApprovedReviewPlanDigest ||
    !verifyAgentProcedureReviewWitnessV3(activation.witness, trusted)
  )
    return null;
  const permit = Object.freeze({});
  milestoneExecutionPermits.set(
    permit,
    Object.freeze({
      sourceDigest: plan.sourceDigest,
      program,
      executionDigest: plan.executionDigest,
      bindingDigest: plan.bindingDigest,
      planDigest: plan.planDigest,
      maxUncheckedMutations: plan.maxUncheckedMutations,
    }),
  );
  return permit;
}
export function consumeAgentProcedureMilestoneExecutionPermitForInterpreterV3(
  permit: unknown,
  expected: Readonly<{
    sourceDigest: string;
    executionDigest: string;
    bindingDigest: string;
    program: object;
  }>,
): number | null {
  const record = milestoneExecutionPermits.get(permit as object);
  milestoneExecutionPermits.delete(permit as object);
  return record && digest(record.planDigest) &&
    record.sourceDigest === expected.sourceDigest &&
    record.executionDigest === expected.executionDigest &&
    record.bindingDigest === expected.bindingDigest &&
    record.program === expected.program &&
    Number.isSafeInteger(record.maxUncheckedMutations) &&
    record.maxUncheckedMutations >= 1 && record.maxUncheckedMutations <= 4
    ? record.maxUncheckedMutations
    : null;
}
export async function digestAgentProcedureV3Domain(
  value: unknown,
  domain:
    'receipt' | 'review-plan' | 'checkpoint' | 'cursor' | 'review-witness',
): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('WebCrypto SubtleCrypto is unavailable.');
  const canonical = canonicalStableJson({
    domain: `gimpshop/${domain}/v3`,
    value,
  });
  const output = await subtle.digest(
    'SHA-256',
    new TextEncoder().encode(canonical),
  );
  return Array.from(new Uint8Array(output), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}
export { EMPTY_RECEIPT_DIGEST };
