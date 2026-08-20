/**
 * Provider-free V3 interpreter. It executes only the structured compiler IR;
 * V2 procedures, primitive templates, provider output, and Jobs never enter
 * this module.
 */
import type {
  AgentImageInspectionMetric,
  AgentImageInspectionRequest,
} from '../agent/agentImageInspection';
import type {
  AgentProcedureV3Condition,
  AgentProcedureV3Instruction,
  AgentProcedureV3Ir,
} from './agentProcedureV3';
import {
  AGENT_PROCEDURE_EXECUTION_CONTRACT_V3,
  digestAgentProcedureReceiptV3,
  digestAgentProcedureV3Domain,
  EMPTY_RECEIPT_DIGEST,
  parseAgentProcedureCheckpointV3,
  validateAgentProcedureCheckpointV3,
  type AgentProcedureCheckpointV3,
  type AgentProcedureCursorFrameV3,
  type AgentProcedureCursorV3,
  type AgentProcedureReceiptV3,
  consumeAgentProcedureMilestoneExecutionPermitForInterpreterV3,
} from './agentProcedureExecutionContractV3';
import {
  admitsAgentProcedureExecutionPolicyV3,
  admitsAgentProcedureIrExecutionPolicyV3,
  MAX_AGENT_PROCEDURE_CHECKPOINT_ENVIRONMENT_V3,
  MAX_AGENT_PROCEDURE_CHECKPOINT_RECEIPTS_V3,
} from './agentProcedureExecutionPolicyV3';

const ROOT_NODE_ID = 'root';
const DIGEST = /^[a-f0-9]{64}$/;
const IDENTIFIER = /^[A-Za-z][A-Za-z0-9._:-]{0,95}$/;
const DEFAULT_BINDING_DIGEST = '0'.repeat(64);
const OWN = Object.prototype.hasOwnProperty;
const trustedInterpreterStates = new WeakSet<object>();

const FIELDS_BY_METRIC: Readonly<
  Record<AgentImageInspectionMetric, readonly string[]>
> = Object.freeze({
  'luminance-percentiles': Object.freeze(['p01', 'p50', 'p99']),
  'channel-means': Object.freeze(['red', 'green', 'blue']),
  clipping: Object.freeze(['shadows', 'highlights']),
  contrast: Object.freeze(['p01ToP99']),
  noise: Object.freeze(['localResidual']),
  'edge-sharpness': Object.freeze(['adjacentRgbDelta']),
  'alpha-coverage': Object.freeze(['meanOpacity', 'nonTransparent']),
  // Deliberate change (ADR 0031/0033): the inspection union widened; the V3
  // interpreter's admitted-metric grammar is unchanged, so these rows become
  // reachable only if a future ADR admits the new metrics into procedures.
  'luminance-histogram': Object.freeze([
    'bin00', 'bin01', 'bin02', 'bin03', 'bin04', 'bin05', 'bin06', 'bin07',
    'bin08', 'bin09', 'bin10', 'bin11', 'bin12', 'bin13', 'bin14', 'bin15',
  ]),
  'zone-stats': Object.freeze([
    'shadowsMean', 'shadowsClippedLo', 'shadowsClippedHi',
    'midtonesMean', 'midtonesClippedLo', 'midtonesClippedHi',
    'highlightsMean', 'highlightsClippedLo', 'highlightsClippedHi',
  ]),
  'white-balance': Object.freeze(['redGreen', 'blueGreen']),
  saturation: Object.freeze(['meanChroma', 'p95Chroma', 'gamutClipped']),
  'selection-coverage': Object.freeze(['coverageOfBounds', 'coverageOfDocument']),
});

export type AgentProcedureInterpreterStatusV3 =
  'complete' | 'review-required' | 'attention-required' | 'stopped';

export interface AgentProcedureInspectionResultV3 {
  readonly values: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** Digest emitted by the closed local inspector over its numeric result. */
  readonly digest: string;
}

export interface AgentProcedureInterpreterEnvironmentEntryV3 {
  readonly kind: 'inspection' | 'postcondition';
  readonly nodeId: string;
  readonly bind: string;
  readonly inspectionDigest: string;
  readonly values: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** Receipt whose digest authenticates this exact retained result. */
  readonly receiptDigest: string;
}

export interface AgentProcedureInterpreterStateV3 {
  readonly checkpoint: AgentProcedureCheckpointV3;
  readonly environment: readonly AgentProcedureInterpreterEnvironmentEntryV3[];
}

export interface AgentProcedureInterpreterAdapterV3 {
  readonly revision: () => number;
  inspect(
    request: AgentImageInspectionRequest,
  ): Promise<AgentProcedureInspectionResultV3 | null>;
  /** A closed native command. It must return an exact +1 committed witness. */
  mutate(
    role: string,
    args: Readonly<Record<string, unknown>>,
    signal?: AbortSignal,
  ): Promise<Readonly<{
    committed: boolean;
    revisionBefore: number;
    revisionAfter: number;
    commandWitnessDigest: string;
    invariantObservedDigest: string;
  }> | null>;
  /** Called synchronously with the complete structured state after a mutation. */
  persist(state: AgentProcedureInterpreterStateV3): boolean | Promise<boolean>;
}

export interface AgentProcedureInterpreterResultV3 {
  readonly status: AgentProcedureInterpreterStatusV3;
  readonly receipts: readonly AgentProcedureReceiptV3[];
  readonly state?: AgentProcedureInterpreterStateV3;
  readonly code?: string;
}

export interface AgentProcedureInterpreterRunOptionsV3 {
  readonly signal?: AbortSignal;
  readonly bindingDigest?: string;
  readonly resume?: unknown;
  /** Only a locally-created initial state may opt into an empty receipt chain. */
  readonly allowInitialCursor?: false | 'trusted-initial';
  /**
   * A local, already-reviewed workspace may execute this many checked-local
   * mutations before returning a review boundary.  Imported source never
   * reaches this option; invalid values retain the literal one-edit behavior.
   */
  readonly milestonePermit?: unknown;
}

type Environment = Map<string, AgentProcedureInspectionResultV3>;
type ReceiptInput =
  | Omit<
      Extract<AgentProcedureReceiptV3, { kind: 'inspection' }>,
      'resultDigest'
    >
  | Omit<Extract<AgentProcedureReceiptV3, { kind: 'branch' }>, 'resultDigest'>
  | Omit<Extract<AgentProcedureReceiptV3, { kind: 'mutation' }>, 'resultDigest'>
  | Omit<
      Extract<AgentProcedureReceiptV3, { kind: 'assertion' }>,
      'resultDigest'
    >;

interface RuntimeBlockFrame {
  readonly kind: 'block';
  readonly block: Extract<
    AgentProcedureCursorFrameV3,
    { kind: 'block' }
  >['block'];
  readonly nodeId: string;
  readonly instructions: readonly AgentProcedureV3Instruction[];
  index: number;
}

interface RuntimeForeachFrame {
  readonly kind: 'foreach';
  readonly nodeId: string;
  readonly instruction: AgentProcedureV3Instruction;
  iteration: number;
  role: string;
}

type RuntimeFrame = RuntimeBlockFrame | RuntimeForeachFrame;

interface ReplayResult {
  readonly frames: RuntimeFrame[];
  readonly environment: Environment;
  readonly receiptDigests: ReadonlySet<string>;
}

function frozen<T extends object>(value: T): Readonly<T> {
  return Object.freeze(value);
}

function exactRecord(
  value: unknown,
  expectedKeys: readonly string[],
): Record<string, unknown> | null {
  try {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      Object.getPrototypeOf(value) !== Object.prototype ||
      Object.getOwnPropertySymbols(value).length > 0
    )
      return null;
    const names = Object.getOwnPropertyNames(value);
    if (names.length !== expectedKeys.length) return null;
    const detached: Record<string, unknown> = {};
    for (let index = 0; index < expectedKeys.length; index += 1) {
      const key = expectedKeys[index]!;
      if (!names.includes(key)) return null;
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (
        !descriptor ||
        !descriptor.enumerable ||
        !OWN.call(descriptor, 'value')
      )
        return null;
      detached[key] = descriptor.value;
    }
    return detached;
  } catch {
    return null;
  }
}

function denseArray(value: unknown, max: number): readonly unknown[] | null {
  try {
    if (
      !Array.isArray(value) ||
      Object.getPrototypeOf(value) !== Array.prototype
    )
      return null;
    const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
    if (
      !lengthDescriptor ||
      lengthDescriptor.enumerable ||
      !OWN.call(lengthDescriptor, 'value') ||
      typeof lengthDescriptor.value !== 'number' ||
      !Number.isSafeInteger(lengthDescriptor.value) ||
      lengthDescriptor.value < 0 ||
      lengthDescriptor.value > max
    )
      return null;
    const length = lengthDescriptor.value;
    const ownKeys = Reflect.ownKeys(value);
    if (
      ownKeys.length !== length + 1 ||
      !ownKeys.includes('length') ||
      ownKeys.some((key) => typeof key !== 'string')
    )
      return null;
    for (let index = 0; index < length; index += 1) {
      if (!ownKeys.includes(String(index))) return null;
    }
    const detached: unknown[] = [];
    for (let index = 0; index < length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (
        !descriptor ||
        !descriptor.enumerable ||
        !OWN.call(descriptor, 'value')
      )
        return null;
      detached.push(descriptor.value);
    }
    return detached;
  } catch {
    return null;
  }
}

function copyValues(
  value: unknown,
): Readonly<Record<string, Readonly<Record<string, number>>>> | null {
  const metrics = value && exactMetricRecord(value);
  if (!metrics) return null;
  const output: Record<string, Readonly<Record<string, number>>> = {};
  const metricNames = Object.keys(metrics);
  if (metricNames.length === 0 || metricNames.length > 7) return null;
  for (
    let metricIndex = 0;
    metricIndex < metricNames.length;
    metricIndex += 1
  ) {
    const metric = metricNames[metricIndex]!;
    if (!OWN.call(FIELDS_BY_METRIC, metric)) return null;
    const row = exactMetricRecord((metrics as Record<string, unknown>)[metric]);
    if (!row) return null;
    const fieldNames = Object.keys(row);
    const allowed = FIELDS_BY_METRIC[metric as AgentImageInspectionMetric];
    if (
      !allowed ||
      fieldNames.length === 0 ||
      fieldNames.length > allowed.length
    )
      return null;
    const copied: Record<string, number> = {};
    for (let fieldIndex = 0; fieldIndex < fieldNames.length; fieldIndex += 1) {
      const field = fieldNames[fieldIndex]!;
      const number = row[field];
      if (
        !allowed.includes(field) ||
        typeof number !== 'number' ||
        !Number.isSafeInteger(number) ||
        number < 0 ||
        number > 10_000
      )
        return null;
      copied[field] = number;
    }
    output[metric] = frozen(copied);
  }
  return frozen(output);
}

function exactMetricRecord(value: unknown): Record<string, unknown> | null {
  try {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      Object.getPrototypeOf(value) !== Object.prototype ||
      Object.getOwnPropertySymbols(value).length > 0
    )
      return null;
    const names = Object.getOwnPropertyNames(value);
    const detached: Record<string, unknown> = {};
    for (let index = 0; index < names.length; index += 1) {
      const name = names[index]!;
      const descriptor = Object.getOwnPropertyDescriptor(value, name);
      if (
        !descriptor ||
        !descriptor.enumerable ||
        !OWN.call(descriptor, 'value')
      )
        return null;
      detached[name] = descriptor.value;
    }
    return detached;
  } catch {
    return null;
  }
}

function inspectionMatchesRequest(
  values: AgentProcedureInspectionResultV3['values'],
  request: AgentImageInspectionRequest,
): boolean {
  const metricNames = Object.keys(values);
  if (metricNames.length !== request.metrics.length) return false;
  for (let index = 0; index < request.metrics.length; index += 1) {
    const metric = request.metrics[index]!;
    const row = values[metric];
    const expectedFields = FIELDS_BY_METRIC[metric];
    if (!row || !expectedFields) return false;
    const fields = Object.keys(row);
    if (fields.length !== expectedFields.length) return false;
    for (
      let fieldIndex = 0;
      fieldIndex < expectedFields.length;
      fieldIndex += 1
    )
      if (typeof row[expectedFields[fieldIndex]!] !== 'number') return false;
  }
  return true;
}

function parseEnvironmentEntry(
  value: unknown,
): AgentProcedureInterpreterEnvironmentEntryV3 | null {
  const raw = exactRecord(value, [
    'kind',
    'nodeId',
    'bind',
    'inspectionDigest',
    'values',
    'receiptDigest',
  ]);
  if (
    !raw ||
    (raw.kind !== 'inspection' && raw.kind !== 'postcondition') ||
    typeof raw.nodeId !== 'string' ||
    !IDENTIFIER.test(raw.nodeId) ||
    typeof raw.bind !== 'string' ||
    !IDENTIFIER.test(raw.bind) ||
    typeof raw.inspectionDigest !== 'string' ||
    !DIGEST.test(raw.inspectionDigest) ||
    typeof raw.receiptDigest !== 'string' ||
    !DIGEST.test(raw.receiptDigest)
  )
    return null;
  const values = copyValues(raw.values);
  if (!values) return null;
  return frozen({
    kind: raw.kind,
    nodeId: raw.nodeId,
    bind: raw.bind,
    inspectionDigest: raw.inspectionDigest,
    values,
    receiptDigest: raw.receiptDigest,
  });
}

export function parseAgentProcedureInterpreterStateV3(
  value: unknown,
): AgentProcedureInterpreterStateV3 | null {
  const raw = exactRecord(value, ['checkpoint', 'environment']);
  if (!raw) return null;
  const checkpoint = parseAgentProcedureCheckpointV3(raw.checkpoint);
  const inputEnvironment = denseArray(
    raw.environment,
    MAX_AGENT_PROCEDURE_CHECKPOINT_ENVIRONMENT_V3,
  );
  if (!checkpoint || !inputEnvironment) return null;
  const environment: AgentProcedureInterpreterEnvironmentEntryV3[] = [];
  const receiptDigests = new Set<string>();
  for (let index = 0; index < inputEnvironment.length; index += 1) {
    const entry = parseEnvironmentEntry(inputEnvironment[index]);
    if (!entry || receiptDigests.has(entry.receiptDigest)) return null;
    receiptDigests.add(entry.receiptDigest);
    environment.push(entry);
  }
  return frozen({
    checkpoint,
    environment: Object.freeze(environment),
  });
}

function initialRuntimeFrames(ir: AgentProcedureV3Ir): RuntimeFrame[] {
  const frames: RuntimeFrame[] = [
    {
      kind: 'block',
      block: 'root',
      nodeId: ROOT_NODE_ID,
      instructions: ir.instructions,
      index: 0,
    },
  ];
  normalizeRuntimeFrames(frames);
  return frames;
}

function currentBlock(frames: RuntimeFrame[]): RuntimeBlockFrame | null {
  const frame = frames[frames.length - 1];
  return frame?.kind === 'block' ? frame : null;
}

function normalizeRuntimeFrames(frames: RuntimeFrame[]): void {
  for (;;) {
    const block = currentBlock(frames);
    if (!block) return;
    if (block.index < block.instructions.length) {
      const instruction = block.instructions[block.index]!;
      if (instruction.kind !== 'foreach') return;
      const iterations = instruction.iterations ?? [];
      block.index += 1;
      if (iterations.length === 0) continue;
      frames.push({
        kind: 'foreach',
        nodeId: instruction.id,
        instruction,
        iteration: 0,
        role: iterations[0]!,
      });
      frames.push({
        kind: 'block',
        block: 'foreach-body',
        nodeId: instruction.id,
        instructions: instruction.thenInstructions ?? [],
        index: 0,
      });
      continue;
    }
    if (block.block === 'root') return;
    frames.pop();
    const parent = frames[frames.length - 1];
    if (parent?.kind !== 'foreach') continue;
    const iterations = parent.instruction.iterations ?? [];
    const nextIteration = parent.iteration + 1;
    if (nextIteration < iterations.length) {
      parent.iteration = nextIteration;
      parent.role = iterations[nextIteration]!;
      frames.push({
        kind: 'block',
        block: 'foreach-body',
        nodeId: parent.nodeId,
        instructions: parent.instruction.thenInstructions ?? [],
        index: 0,
      });
    } else {
      frames.pop();
    }
  }
}

function cursorFrames(
  frames: readonly RuntimeFrame[],
): readonly AgentProcedureCursorFrameV3[] {
  const output: AgentProcedureCursorFrameV3[] = [];
  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index]!;
    output.push(
      frame.kind === 'block'
        ? frozen({
            kind: 'block' as const,
            block: frame.block,
            nodeId: frame.nodeId,
            index: frame.index,
          })
        : frozen({
            kind: 'foreach' as const,
            nodeId: frame.nodeId,
            iteration: frame.iteration,
            role: frame.role,
          }),
    );
  }
  return Object.freeze(output);
}

function framesEqual(
  left: readonly AgentProcedureCursorFrameV3[],
  right: readonly AgentProcedureCursorFrameV3[],
): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!;
    const b = right[index]!;
    if (a.kind !== b.kind || a.nodeId !== b.nodeId) return false;
    if (a.kind === 'block') {
      if (b.kind !== 'block' || a.block !== b.block || a.index !== b.index)
        return false;
    } else if (
      b.kind !== 'foreach' ||
      a.iteration !== b.iteration ||
      a.role !== b.role
    )
      return false;
  }
  return true;
}

// Unreferenced today: this direct cursor-to-frames restore was superseded by `replayCheckpoint`,
// which rebuilds the frames from the receipt chain instead of trusting the cursor's own shape.
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- retained, not deleted: IMP56 Stage A is lint-only, and removing dead code is Stage C's job under its per-symbol deletion protocol.
function restoreRuntimeFrames(
  ir: AgentProcedureV3Ir,
  cursor: AgentProcedureCursorV3,
): RuntimeFrame[] | null {
  const source = cursor.frames;
  const first = source[0];
  if (
    !first ||
    first.kind !== 'block' ||
    first.block !== 'root' ||
    first.nodeId !== ROOT_NODE_ID ||
    first.index > ir.instructions.length
  )
    return null;
  const frames: RuntimeFrame[] = [
    {
      kind: 'block',
      block: 'root',
      nodeId: ROOT_NODE_ID,
      instructions: ir.instructions,
      index: first.index,
    },
  ];
  for (let index = 1; index < source.length; index += 1) {
    const frame = source[index]!;
    const previous = frames[frames.length - 1];
    if (frame.kind === 'foreach') {
      if (previous?.kind !== 'block' || previous.index < 1) return null;
      const instruction = previous.instructions[previous.index - 1];
      const iterations = instruction?.iterations ?? [];
      if (
        instruction?.kind !== 'foreach' ||
        instruction.id !== frame.nodeId ||
        frame.iteration >= iterations.length ||
        iterations[frame.iteration] !== frame.role
      )
        return null;
      frames.push({
        kind: 'foreach',
        nodeId: frame.nodeId,
        instruction,
        iteration: frame.iteration,
        role: frame.role,
      });
      continue;
    }
    let instructions: readonly AgentProcedureV3Instruction[] | null = null;
    if (frame.block === 'foreach-body') {
      if (previous?.kind !== 'foreach' || previous.nodeId !== frame.nodeId)
        return null;
      instructions = previous.instruction.thenInstructions ?? [];
    } else {
      if (previous?.kind !== 'block' || previous.index < 1) return null;
      const instruction = previous.instructions[previous.index - 1];
      if (instruction?.kind !== 'if' || instruction.id !== frame.nodeId)
        return null;
      instructions =
        frame.block === 'then'
          ? (instruction.thenInstructions ?? [])
          : frame.block === 'else'
            ? (instruction.elseInstructions ?? [])
            : null;
    }
    if (!instructions || frame.index > instructions.length) return null;
    frames.push({
      kind: 'block',
      block: frame.block,
      nodeId: frame.nodeId,
      instructions,
      index: frame.index,
    });
  }
  if (frames[frames.length - 1]?.kind !== 'block') return null;
  const canonical = cursorFrames(frames);
  normalizeRuntimeFrames(frames);
  return framesEqual(canonical, cursorFrames(frames)) ? frames : null;
}

function operand(value: unknown, environment: Environment): number | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as {
    kind?: unknown;
    value?: unknown;
    variable?: unknown;
    metric?: unknown;
    field?: unknown;
  };
  if (
    raw.kind === 'basis-points' &&
    typeof raw.value === 'number' &&
    Number.isSafeInteger(raw.value)
  )
    return raw.value;
  if (
    raw.kind !== 'inspection-value' ||
    typeof raw.variable !== 'string' ||
    typeof raw.metric !== 'string' ||
    typeof raw.field !== 'string'
  )
    return null;
  const number = environment.get(raw.variable)?.values[raw.metric]?.[raw.field];
  return typeof number === 'number' && Number.isSafeInteger(number)
    ? number
    : null;
}

function evaluateCondition(
  condition: AgentProcedureV3Condition,
  environment: Environment,
): boolean | null {
  if (condition.op === 'all' || condition.op === 'any') {
    let matched = condition.op === 'all';
    for (let index = 0; index < condition.conditions.length; index += 1) {
      const result = evaluateCondition(
        condition.conditions[index]!,
        environment,
      );
      if (result === null) return null;
      if (condition.op === 'all' && !result) return false;
      if (condition.op === 'any' && result) return true;
      matched = result;
    }
    return condition.op === 'all' ? matched : false;
  }
  const comparison = condition as Exclude<
    AgentProcedureV3Condition,
    Readonly<{
      readonly op: 'all' | 'any';
      readonly conditions: readonly unknown[];
    }>
  >;
  const left = operand(comparison.left, environment);
  const right = operand(comparison.right, environment);
  if (left === null || right === null) return null;
  if (comparison.op === 'lt') return left < right;
  if (comparison.op === 'lte') return left <= right;
  if (comparison.op === 'eq') return left === right;
  if (comparison.op === 'gte') return left >= right;
  return left > right;
}

async function correlatedInspectionDigest(
  result: AgentProcedureInspectionResultV3,
): Promise<string> {
  return digestAgentProcedureV3Domain(
    {
      inspectionDigest: result.digest,
      values: result.values,
    },
    'receipt',
  );
}

async function conditionDigest(
  condition: AgentProcedureV3Condition,
): Promise<string> {
  return digestAgentProcedureV3Domain(condition, 'receipt');
}

async function appendReceipt(
  receipts: AgentProcedureReceiptV3[],
  value: ReceiptInput,
): Promise<AgentProcedureReceiptV3> {
  const next = frozen({
    ...value,
    resultDigest: await digestAgentProcedureReceiptV3(value),
  } as AgentProcedureReceiptV3);
  receipts.push(next);
  return next;
}

function roleForCall(
  instruction: AgentProcedureV3Instruction,
  frames: readonly RuntimeFrame[],
): string | null {
  if (instruction.target?.kind === 'role') return instruction.target.role;
  const variable = instruction.target?.variable;
  if (!variable) return null;
  for (let index = frames.length - 1; index >= 0; index -= 1) {
    const frame = frames[index]!;
    if (frame.kind === 'foreach' && frame.instruction.as === variable)
      return frame.role;
  }
  return null;
}

function advanceCurrentInstruction(frames: RuntimeFrame[]): boolean {
  const block = currentBlock(frames);
  if (!block || block.index >= block.instructions.length) return false;
  block.index += 1;
  normalizeRuntimeFrames(frames);
  return true;
}

function enterBranch(
  frames: RuntimeFrame[],
  instruction: AgentProcedureV3Instruction,
  selected: 'then' | 'else',
): boolean {
  const block = currentBlock(frames);
  if (!block || block.instructions[block.index] !== instruction) return false;
  block.index += 1;
  frames.push({
    kind: 'block',
    block: selected,
    nodeId: instruction.id,
    instructions:
      selected === 'then'
        ? (instruction.thenInstructions ?? [])
        : (instruction.elseInstructions ?? []),
    index: 0,
  });
  normalizeRuntimeFrames(frames);
  return true;
}

async function environmentEntryMatches(
  entry: AgentProcedureInterpreterEnvironmentEntryV3,
  request: AgentImageInspectionRequest,
  expected: Readonly<{
    kind: 'inspection' | 'postcondition';
    nodeId: string;
    bind: string;
    receiptDigest: string;
    correlatedDigest: string;
  }>,
): Promise<boolean> {
  if (
    entry.kind !== expected.kind ||
    entry.nodeId !== expected.nodeId ||
    entry.bind !== expected.bind ||
    entry.receiptDigest !== expected.receiptDigest ||
    !inspectionMatchesRequest(entry.values, request)
  )
    return false;
  return (
    (await correlatedInspectionDigest({
      digest: entry.inspectionDigest,
      values: entry.values,
    })) === expected.correlatedDigest
  );
}

async function replayCheckpoint(
  ir: AgentProcedureV3Ir,
  state: AgentProcedureInterpreterStateV3,
  allowInitial: boolean,
): Promise<ReplayResult | null> {
  const { checkpoint, environment: retainedEnvironment } = state;
  const entriesByReceipt = new Map<
    string,
    AgentProcedureInterpreterEnvironmentEntryV3
  >();
  for (let index = 0; index < retainedEnvironment.length; index += 1) {
    const entry = retainedEnvironment[index]!;
    if (entriesByReceipt.has(entry.receiptDigest)) return null;
    entriesByReceipt.set(entry.receiptDigest, entry);
  }
  const receipts = checkpoint.receipts;
  if (receipts.length === 0) {
    const frames = initialRuntimeFrames(ir);
    return allowInitial &&
      checkpoint.cursor.milestone === 0 &&
      framesEqual(checkpoint.cursor.frames, cursorFrames(frames)) &&
      retainedEnvironment.length === 0
      ? {
          frames,
          environment: new Map(),
          receiptDigests: new Set(),
        }
      : null;
  }
  let revision = receipts[0]!.revisionBefore;
  let milestone = 0;
  const frames = initialRuntimeFrames(ir);
  const environment: Environment = new Map();
  const usedEnvironment = new Set<string>();
  const receiptDigests = new Set<string>();

  for (
    let receiptIndex = 0;
    receiptIndex < receipts.length;
    receiptIndex += 1
  ) {
    normalizeRuntimeFrames(frames);
    const block = currentBlock(frames);
    const instruction = block?.instructions[block.index];
    const currentReceipt = receipts[receiptIndex]!;
    if (!instruction || currentReceipt.revisionBefore !== revision) return null;
    receiptDigests.add(currentReceipt.resultDigest);

    if (instruction.kind === 'inspect') {
      if (
        currentReceipt.kind !== 'inspection' ||
        currentReceipt.nodeId !== instruction.id ||
        currentReceipt.bind !== instruction.bind ||
        currentReceipt.revisionAfter !== revision ||
        !instruction.args
      )
        return null;
      const entry = entriesByReceipt.get(currentReceipt.resultDigest);
      if (
        !entry ||
        !(await environmentEntryMatches(
          entry,
          instruction.args as AgentImageInspectionRequest,
          {
            kind: 'inspection',
            nodeId: instruction.id,
            bind: instruction.bind!,
            receiptDigest: currentReceipt.resultDigest,
            correlatedDigest: currentReceipt.scopeDigest,
          },
        ))
      )
        return null;
      usedEnvironment.add(entry.receiptDigest);
      environment.set(entry.bind, {
        digest: entry.inspectionDigest,
        values: entry.values,
      });
      if (!advanceCurrentInstruction(frames)) return null;
      continue;
    }

    if (instruction.kind === 'if') {
      if (
        currentReceipt.kind !== 'branch' ||
        currentReceipt.nodeId !== instruction.id ||
        currentReceipt.revisionAfter !== revision ||
        !instruction.when ||
        currentReceipt.conditionDigest !==
          (await conditionDigest(instruction.when))
      )
        return null;
      const selected = evaluateCondition(instruction.when, environment);
      const branch = selected ? 'then' : 'else';
      if (selected === null || currentReceipt.selected !== branch) return null;
      if (!enterBranch(frames, instruction, branch)) return null;
      continue;
    }

    if (
      instruction.kind !== 'call' ||
      currentReceipt.kind !== 'mutation' ||
      currentReceipt.nodeId !== instruction.id ||
      currentReceipt.targetRole !== roleForCall(instruction, frames) ||
      currentReceipt.revisionAfter !== revision + 1 ||
      currentReceipt.invariantKind !== 'native-commit' ||
      !advanceCurrentInstruction(frames)
    )
      return null;
    revision += 1;
    milestone += 1;

    if (instruction.postcondition) {
      receiptIndex += 1;
      const assertion = receipts[receiptIndex];
      if (
        !assertion ||
        assertion.kind !== 'assertion' ||
        assertion.nodeId !== instruction.postcondition.id ||
        assertion.parentCallId !== instruction.id ||
        assertion.revisionBefore !== revision ||
        assertion.revisionAfter !== revision ||
        assertion.conditionDigest !==
          (await conditionDigest(instruction.postcondition.assert))
      )
        return null;
      receiptDigests.add(assertion.resultDigest);
      const entry = entriesByReceipt.get(assertion.resultDigest);
      if (
        !entry ||
        !(await environmentEntryMatches(
          entry,
          instruction.postcondition.inspect,
          {
            kind: 'postcondition',
            nodeId: instruction.postcondition.id,
            bind: instruction.postcondition.bind,
            receiptDigest: assertion.resultDigest,
            correlatedDigest: assertion.inspectionDigest,
          },
        ))
      )
        return null;
      usedEnvironment.add(entry.receiptDigest);
      environment.set(entry.bind, {
        digest: entry.inspectionDigest,
        values: entry.values,
      });
      const passed = evaluateCondition(
        instruction.postcondition.assert,
        environment,
      );
      if (
        passed === null ||
        assertion.outcome !== (passed ? 'passed' : 'failed')
      )
        return null;
    }
  }
  normalizeRuntimeFrames(frames);
  if (
    revision !== checkpoint.cursor.revision ||
    milestone !== checkpoint.cursor.milestone ||
    !framesEqual(checkpoint.cursor.frames, cursorFrames(frames)) ||
    usedEnvironment.size !== retainedEnvironment.length
  )
    return null;
  return { frames, environment, receiptDigests };
}

async function validateAndReplayState(
  ir: AgentProcedureV3Ir,
  state: AgentProcedureInterpreterStateV3,
  options: Readonly<{
    revision: number;
    bindingDigest: string;
    allowInitial: boolean;
  }>,
): Promise<ReplayResult | null> {
  if (
    state.checkpoint.cursor.sourceDigest !== ir.sourceDigest ||
    state.checkpoint.cursor.executionDigest !== ir.executionDigest ||
    state.checkpoint.cursor.bindingDigest !== options.bindingDigest ||
    state.checkpoint.cursor.revision !== options.revision
  )
    return null;
  const replay = await replayCheckpoint(ir, state, options.allowInitial);
  if (!replay) return null;
  const valid = await validateAgentProcedureCheckpointV3(state.checkpoint, {
    revision: options.revision,
    expectedSourceDigest: ir.sourceDigest,
    expectedExecutionDigest: ir.executionDigest,
    expectedBindingDigest: options.bindingDigest,
    expectedInitialReceiptDigest: EMPTY_RECEIPT_DIGEST,
    ...(options.allowInitial
      ? { allowInitialCursor: 'trusted-initial' as const }
      : {}),
    isCursorLegal: async (cursor) =>
      framesEqual(cursor.frames, cursorFrames(replay.frames)),
    isReceiptLegal: async (receipt) =>
      replay.receiptDigests.has(receipt.resultDigest),
  });
  return valid ? replay : null;
}

export async function validateAgentProcedureInterpreterStateV3(
  ir: AgentProcedureV3Ir,
  value: unknown,
  options: Readonly<{
    revision: number;
    bindingDigest: string;
    allowInitialCursor?: false | 'trusted-initial';
  }>,
): Promise<boolean> {
  if (
    !value ||
    typeof value !== 'object' ||
    !trustedInterpreterStates.has(value)
  )
    return false;
  const parsed = parseAgentProcedureInterpreterStateV3(value);
  if (
    !parsed ||
    !Number.isSafeInteger(options.revision) ||
    options.revision < 0 ||
    !DIGEST.test(options.bindingDigest)
  )
    return false;
  return Boolean(
    await validateAndReplayState(ir, parsed, {
      revision: options.revision,
      bindingDigest: options.bindingDigest,
      allowInitial: options.allowInitialCursor === 'trusted-initial',
    }),
  );
}

function buildCursor(
  ir: AgentProcedureV3Ir,
  bindingDigest: string,
  frames: readonly RuntimeFrame[],
  revision: number,
  milestone: number,
): AgentProcedureCursorV3 {
  return frozen({
    version: AGENT_PROCEDURE_EXECUTION_CONTRACT_V3,
    sourceDigest: ir.sourceDigest,
    executionDigest: ir.executionDigest,
    bindingDigest,
    profileId: 'procedure-m' as const,
    frames: cursorFrames(frames),
    revision,
    milestone,
    terminalRevision: revision,
  });
}

function buildState(
  ir: AgentProcedureV3Ir,
  bindingDigest: string,
  frames: readonly RuntimeFrame[],
  revision: number,
  milestone: number,
  receipts: readonly AgentProcedureReceiptV3[],
  environment: readonly AgentProcedureInterpreterEnvironmentEntryV3[],
): AgentProcedureInterpreterStateV3 {
  const state = frozen({
    checkpoint: frozen({
      cursor: buildCursor(ir, bindingDigest, frames, revision, milestone),
      receipts: Object.freeze([...receipts]),
    }),
    environment: Object.freeze([...environment]),
  });
  trustedInterpreterStates.add(state);
  return state;
}

export function createInitialAgentProcedureInterpreterStateV3(
  ir: AgentProcedureV3Ir,
  bindingDigest: string,
  revision: number,
): AgentProcedureInterpreterStateV3 | null {
  if (
    !DIGEST.test(bindingDigest) ||
    !Number.isSafeInteger(revision) ||
    revision < 0
  )
    return null;
  return buildState(
    ir,
    bindingDigest,
    initialRuntimeFrames(ir),
    revision,
    0,
    [],
    [],
  );
}

function result(
  status: AgentProcedureInterpreterStatusV3,
  receipts: readonly AgentProcedureReceiptV3[],
  options: Readonly<{
    state?: AgentProcedureInterpreterStateV3;
    code?: string;
  }> = {},
): AgentProcedureInterpreterResultV3 {
  return frozen({
    status,
    receipts: Object.freeze([...receipts]),
    ...(options.state ? { state: options.state } : {}),
    ...(options.code ? { code: options.code } : {}),
  });
}

/**
 * Runs local reads until exactly one mutation settles, checkpoints that
 * mutation, then returns for a fresh exact-preview review.
 */
async function runAgentProcedureInterpreterV3Internal(
  ir: AgentProcedureV3Ir,
  adapter: AgentProcedureInterpreterAdapterV3,
  options: AgentProcedureInterpreterRunOptionsV3 = {},
): Promise<AgentProcedureInterpreterResultV3> {
  if (
    !admitsAgentProcedureExecutionPolicyV3(ir.procedure) ||
    !admitsAgentProcedureIrExecutionPolicyV3(ir)
  )
    return result('stopped', [], { code: 'policy-invalid' });
  const bindingDigest = options.bindingDigest ?? DEFAULT_BINDING_DIGEST;
  const revision = adapter.revision();
  const supplied =
    options.resume ??
    createInitialAgentProcedureInterpreterStateV3(ir, bindingDigest, revision);
  if (
    !supplied ||
    typeof supplied !== 'object' ||
    !trustedInterpreterStates.has(supplied)
  )
    return result('stopped', [], { code: 'checkpoint-invalid' });
  const parsed = parseAgentProcedureInterpreterStateV3(supplied);
  if (!parsed || !DIGEST.test(bindingDigest))
    return result('stopped', [], { code: 'checkpoint-invalid' });
  const replay = await validateAndReplayState(ir, parsed, {
    revision,
    bindingDigest,
    allowInitial:
      options.resume === undefined ||
      options.allowInitialCursor === 'trusted-initial',
  });
  if (!replay)
    return result('stopped', parsed.checkpoint.receipts, {
      code: 'checkpoint-invalid',
    });

  const frames = replay.frames;
  const environment = replay.environment;
  const receipts = [...parsed.checkpoint.receipts];
  const environmentEntries = [...parsed.environment];
  let currentRevision = parsed.checkpoint.cursor.revision;
  let milestone = parsed.checkpoint.cursor.milestone;
  let priorReceiptDigest =
    receipts[receipts.length - 1]?.resultDigest ?? EMPTY_RECEIPT_DIGEST;
  const maxMutationsBeforeReview =
    consumeAgentProcedureMilestoneExecutionPermitForInterpreterV3(options.milestonePermit, {
      sourceDigest: ir.sourceDigest,
      executionDigest: ir.executionDigest,
      bindingDigest,
      program: ir,
    }) ?? 1;
  let mutationsSinceReview = 0;
  let lastPersistedMutationState: AgentProcedureInterpreterStateV3 | null = null;

  const append = async (input: ReceiptInput) => {
    const next = await appendReceipt(receipts, input);
    priorReceiptDigest = next.resultDigest;
    return next;
  };

  for (;;) {
    normalizeRuntimeFrames(frames);
    const block = currentBlock(frames);
    const instruction = block?.instructions[block.index];
    if (options.signal?.aborted)
      return result('stopped', receipts, { code: 'cancelled' });
    if (adapter.revision() !== currentRevision)
      return result('stopped', receipts, { code: 'revision-changed' });
    if (!instruction) {
      // Reads/branches after a native call must not turn an unchecked span
      // into a terminal completion. Resume from the last authenticated
      // mutation checkpoint after the human reviews the exact final pixels.
      if (mutationsSinceReview > 0 && lastPersistedMutationState)
        return result('review-required', receipts, {
          state: lastPersistedMutationState,
          code: 'final-review-required',
        });
      const terminal = buildState(
        ir,
        bindingDigest,
        frames,
        currentRevision,
        milestone,
        receipts,
        environmentEntries,
      );
      return result('complete', receipts, { state: terminal });
    }

    if (instruction.kind === 'inspect') {
      if (
        receipts.length >= MAX_AGENT_PROCEDURE_CHECKPOINT_RECEIPTS_V3 ||
        environmentEntries.length >=
          MAX_AGENT_PROCEDURE_CHECKPOINT_ENVIRONMENT_V3 ||
        !instruction.args ||
        !instruction.bind
      )
        return result('stopped', receipts, { code: 'checkpoint-capacity' });
      let inspected: AgentProcedureInspectionResultV3 | null = null;
      try {
        inspected = await adapter.inspect(
          instruction.args as AgentImageInspectionRequest,
        );
      } catch {
        inspected = null;
      }
      const copiedValues = copyValues(inspected?.values);
      if (
        !inspected ||
        !DIGEST.test(inspected.digest) ||
        !copiedValues ||
        !inspectionMatchesRequest(
          copiedValues,
          instruction.args as AgentImageInspectionRequest,
        ) ||
        adapter.revision() !== currentRevision
      )
        return result('stopped', receipts, { code: 'read-unavailable' });
      const retainedResult = frozen({
        digest: inspected.digest,
        values: copiedValues,
      });
      const scopeDigest = await correlatedInspectionDigest(retainedResult);
      const receipt = await append({
        kind: 'inspection',
        nodeId: instruction.id,
        revisionBefore: currentRevision,
        revisionAfter: currentRevision,
        priorReceiptDigest,
        bind: instruction.bind,
        scopeDigest,
      });
      environment.set(instruction.bind, retainedResult);
      environmentEntries.push(
        frozen({
          kind: 'inspection' as const,
          nodeId: instruction.id,
          bind: instruction.bind,
          inspectionDigest: inspected.digest,
          values: copiedValues,
          receiptDigest: receipt.resultDigest,
        }),
      );
      if (!advanceCurrentInstruction(frames))
        return result('stopped', receipts, { code: 'cursor-invalid' });
      continue;
    }

    if (instruction.kind === 'if') {
      if (
        receipts.length >= MAX_AGENT_PROCEDURE_CHECKPOINT_RECEIPTS_V3 ||
        !instruction.when
      )
        return result('stopped', receipts, { code: 'checkpoint-capacity' });
      const selected = evaluateCondition(instruction.when, environment);
      if (selected === null)
        return result('stopped', receipts, {
          code: 'condition-unavailable',
        });
      const branch = selected ? 'then' : 'else';
      await append({
        kind: 'branch',
        nodeId: instruction.id,
        revisionBefore: currentRevision,
        revisionAfter: currentRevision,
        priorReceiptDigest,
        conditionDigest: await conditionDigest(instruction.when),
        selected: branch,
      });
      if (!enterBranch(frames, instruction, branch))
        return result('stopped', receipts, { code: 'cursor-invalid' });
      continue;
    }

    if (instruction.kind !== 'call' || !instruction.args)
      return result('stopped', receipts, { code: 'cursor-invalid' });
    const receiptCapacity = instruction.postcondition ? 2 : 1;
    const environmentCapacity = instruction.postcondition ? 1 : 0;
    if (
      receipts.length + receiptCapacity >
        MAX_AGENT_PROCEDURE_CHECKPOINT_RECEIPTS_V3 ||
      environmentEntries.length + environmentCapacity >
        MAX_AGENT_PROCEDURE_CHECKPOINT_ENVIRONMENT_V3
    )
      return result('stopped', receipts, { code: 'checkpoint-capacity' });
    const role = roleForCall(instruction, frames);
    if (!role)
      return result('stopped', receipts, { code: 'target-unavailable' });
    const before = currentRevision;
    let outcome: Awaited<ReturnType<typeof adapter.mutate>> = null;
    try {
      outcome = await adapter.mutate(
        role,
        instruction.args as Readonly<Record<string, unknown>>,
        options.signal,
      );
    } catch {
      outcome = null;
    }
    const after = adapter.revision();
    if (
      !outcome ||
      !outcome.committed ||
      outcome.revisionBefore !== before ||
      outcome.revisionAfter !== before + 1 ||
      !DIGEST.test(outcome.commandWitnessDigest) ||
      !DIGEST.test(outcome.invariantObservedDigest) ||
      after !== before + 1
    ) {
      if (after === before)
        return result('stopped', receipts, {
          code: options.signal?.aborted ? 'cancelled' : 'execution-failed',
        });
      return result('attention-required', receipts, {
        code: 'commit-state-uncertain',
      });
    }
    currentRevision = after;
    if (!advanceCurrentInstruction(frames))
      return result('attention-required', receipts, {
        code: 'cursor-invalid-after-mutation',
      });
    await append({
      kind: 'mutation',
      nodeId: instruction.id,
      revisionBefore: before,
      revisionAfter: after,
      priorReceiptDigest,
      targetRole: role,
      commandWitnessDigest: outcome.commandWitnessDigest,
      invariantKind: 'native-commit',
      invariantObservedDigest: outcome.invariantObservedDigest,
    });
    milestone += 1;
    mutationsSinceReview += 1;

    let postconditionCode: string | undefined;
    if (instruction.postcondition) {
      let checked: AgentProcedureInspectionResultV3 | null = null;
      try {
        // Once a native commit is proven, Stop is cooperative: settle its
        // postcondition/checkpoint before returning even if the signal fired.
        checked = await adapter.inspect(instruction.postcondition.inspect);
      } catch {
        checked = null;
      }
      const copiedValues = copyValues(checked?.values);
      if (
        !checked ||
        !DIGEST.test(checked.digest) ||
        !copiedValues ||
        !inspectionMatchesRequest(
          copiedValues,
          instruction.postcondition.inspect,
        ) ||
        adapter.revision() !== currentRevision
      ) {
        postconditionCode = 'postcondition-unavailable';
      } else {
        const retainedResult = frozen({
          digest: checked.digest,
          values: copiedValues,
        });
        const inspectionDigest =
          await correlatedInspectionDigest(retainedResult);
        environment.set(instruction.postcondition.bind, retainedResult);
        const passed = evaluateCondition(
          instruction.postcondition.assert,
          environment,
        );
        if (passed === null) {
          postconditionCode = 'postcondition-unavailable';
        } else {
          const assertion = await append({
            kind: 'assertion',
            nodeId: instruction.postcondition.id,
            revisionBefore: currentRevision,
            revisionAfter: currentRevision,
            priorReceiptDigest,
            parentCallId: instruction.id,
            inspectionDigest,
            conditionDigest: await conditionDigest(
              instruction.postcondition.assert,
            ),
            outcome: passed ? 'passed' : 'failed',
          });
          environmentEntries.push(
            frozen({
              kind: 'postcondition' as const,
              nodeId: instruction.postcondition.id,
              bind: instruction.postcondition.bind,
              inspectionDigest: checked.digest,
              values: copiedValues,
              receiptDigest: assertion.resultDigest,
            }),
          );
          if (!passed) postconditionCode = 'postcondition-failed';
        }
      }
    }

    const checkpointState = buildState(
      ir,
      bindingDigest,
      frames,
      currentRevision,
      milestone,
      receipts,
      environmentEntries,
    );
    const authenticatedCheckpoint =
      postconditionCode === 'postcondition-unavailable'
        ? null
        : await validateAndReplayState(ir, checkpointState, {
            revision: currentRevision,
            bindingDigest,
            allowInitial: false,
          });
    if (
      postconditionCode !== 'postcondition-unavailable' &&
      !authenticatedCheckpoint
    )
      return result('attention-required', receipts, {
        state: checkpointState,
        code: 'checkpoint-validation-failed-after-mutation',
      });
    let persisted = false;
    try {
      persisted = (await adapter.persist(checkpointState)) === true;
    } catch {
      persisted = false;
    }
    if (!persisted)
      return result('attention-required', receipts, {
        state: checkpointState,
        code: 'checkpoint-failed-after-mutation',
      });
    lastPersistedMutationState = checkpointState;
    if (postconditionCode === 'postcondition-unavailable')
      return result('attention-required', receipts, {
        state: checkpointState,
        code: postconditionCode,
      });
    // A Stop that arrives after a proven, persisted native mutation is a
    // review boundary, never a pre-commit cancellation. Preserve the exact
    // checkpoint and recovery witness for the mounted workspace.
    if (options.signal?.aborted)
      return result('review-required', receipts, {
        state: checkpointState,
        code: 'cancelled-after-mutation',
      });
    if (postconditionCode)
      return result('review-required', receipts, {
        state: checkpointState,
        code: postconditionCode,
      });
    normalizeRuntimeFrames(frames);
    if (!currentBlock(frames)?.instructions[currentBlock(frames)!.index])
      return result('review-required', receipts, {
        state: checkpointState,
        code: 'final-review-required',
      });
    if (!postconditionCode && mutationsSinceReview < maxMutationsBeforeReview)
      continue;
    return result('review-required', receipts, {
      state: checkpointState,
      ...(postconditionCode ? { code: postconditionCode } : {}),
    });
  }
}

/**
 * The resume boundary accepts `unknown`, but no hostile object, digest failure,
 * or adapter exception may strand the mounted execution lease. A thrown error
 * is conservatively attention-required because publication may already have
 * happened even when the interpreter could not finish its proof.
 */
export async function runAgentProcedureInterpreterV3(
  ir: AgentProcedureV3Ir,
  adapter: AgentProcedureInterpreterAdapterV3,
  options: AgentProcedureInterpreterRunOptionsV3 = {},
): Promise<AgentProcedureInterpreterResultV3> {
  try {
    return await runAgentProcedureInterpreterV3Internal(ir, adapter, options);
  } catch {
    return result('attention-required', [], {
      code: 'interpreter-unavailable',
    });
  }
}
