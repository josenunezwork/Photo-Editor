/**
 * Run → Procedure recorder: turns one Interactive Agent Run's ordered ledger
 * of accepted, proven mutations into a literal `agent-procedure-v3` document,
 * or refuses with exactly one closed coded reason.
 *
 * The recorder grants nothing. Its output is an ordinary V3 source document:
 * importing it goes through the exact same versioned admission, audit, role
 * binding, exact preview, and per-mutation human review as a hand-written
 * procedure (`agentProcedureVersionedWorkspacePolicy` →
 * `agentProcedureWorkspacePolicyV3`). Emission is all-or-nothing: if any
 * accepted mutation cannot be expressed exactly in the V3 language, the whole
 * export refuses — a procedure that silently drops a step is a trap.
 *
 * ## Accepted-mutation ledger retention (IN-TAB MEMORY ONLY)
 * The ledger this module defines records each accepted proposal's tool,
 * verbatim arguments, local target descriptor, and proven revision pair. It
 * is:
 * - **never persisted** — it lives only in the Agent Run workspace's component
 *   memory; no code path writes it to IndexedDB, Jobs, history, or storage;
 * - **never added to receipts, requests, or handoffs** — `AgentRunReceiptV1`
 *   is untouched, and no provider request or companion POST reads it; the
 *   only export is the recorded V3 document below, in which every target has
 *   already been reduced to a symbolic role;
 * - **local-identity-bearing by design** — target descriptors hold the exact
 *   local layer id and type so distinct targets group into distinct roles;
 *   those identities exist only to compute the grouping and never appear in
 *   the emitted document (no layer id, name, index, or handle survives);
 * - **cleared with the run identity** — the workspace resets it wherever it
 *   resets the run's journal/authority refs (new run, goal edit, Clear,
 *   Revise, document change, checked Undo, recovery hydration);
 * - **bounded, never truncated** — appends are capped at the run's mutation
 *   budget; an overflow poisons the ledger (`overflowed`) so a later export
 *   refuses instead of silently dropping an accepted step.
 */
import { MAX_AGENT_MUTATIONS, canonicalStableJson } from '@/lib/automation/agent/agentRunProtocol';
import { parseAgentSetLayerPropertiesV1 } from '@/lib/automation/agent/agentDocumentGraph';
import {
  AGENT_PROCEDURE_V3_VERSION,
  parseAgentProcedureV3,
  type AgentProcedureV3,
} from '@/lib/automation/procedure/agentProcedureV3';

export const AGENT_RUN_PROCEDURE_RECORDER_VERSION =
  'agent-run-procedure-recorder-v1' as const;
/** Fixed download filename; the content is a literal V3 source document. */
export const AGENT_RUN_PROCEDURE_FILENAME =
  'recorded-run.agent-procedure-v3.json';
/** Ledger appends are capped at the run's own mutation budget. */
export const MAX_AGENT_RUN_PROCEDURE_LEDGER_ENTRIES = MAX_AGENT_MUTATIONS;
/**
 * Keep this paired with the Reviewed Procedure workspace's admission cap for
 * `after-every-mutation` sources (`agentProcedureWorkspacePolicyV3`): the
 * emitted document always uses that legacy review policy, so a recording with
 * more mutations than the importer would admit must refuse here, not there.
 */
export const MAX_AGENT_RUN_PROCEDURE_V3_MUTATIONS = 4;

const OWN = Object.prototype.hasOwnProperty;
const HANDLE = /^layer-(?:[1-9]|[1-9][0-9]{1,2})$/;
const LAYER_TYPES = new Set(['raster', 'text', 'group', 'adjustment']);
/** The only Agent Run mutation the V3 language can express today. */
const EXPRESSIBLE_TOOL = 'gimpshop.set_layer_properties';
/**
 * Spatial and authority-bearing mutations can never enter an exportable
 * procedure, by policy rather than by grammar gap: coordinates, raster
 * geometry, canvas size, and checkpoint-revert authority are exactly the
 * classes ADR 0005–0008 keep out of reviewed procedures.
 */
const SPATIAL_OR_AUTHORITY_TOOLS = new Set([
  'gimpshop.select_rect',
  'gimpshop.transform_layer',
  'gimpshop.transform_raster_layer',
  'gimpshop.resize_canvas',
  'gimpshop.revert_last_agent_change',
]);
/** Every other known Agent Run mutation tool; a V3 grammar gap, not corruption. */
const KNOWN_INEXPRESSIBLE_TOOLS = new Set([
  'gimpshop.apply_recipe',
  'gimpshop.add_adjustment',
  'gimpshop.apply_portable_look',
  'gimpshop.add_text_layer',
  'gimpshop.manage_effect',
  'gimpshop.manage_selection',
  'gimpshop.manage_layer_stack',
]);

export type AgentAcceptedMutationTargetTypeV1 =
  | 'raster'
  | 'text'
  | 'group'
  | 'adjustment';

/** LOCAL-ONLY layer identity; see the module retention docs. Never exported. */
export interface AgentAcceptedMutationTargetV1 {
  readonly layerId: string;
  readonly layerType: AgentAcceptedMutationTargetTypeV1;
}

export interface AgentAcceptedMutationLedgerEntryV1 {
  readonly tool: string;
  /** Verbatim copy of the accepted proposal's arguments, detached and frozen. */
  readonly args: Readonly<Record<string, unknown>>;
  /** Present only when the accepted target could be described locally. */
  readonly target: AgentAcceptedMutationTargetV1 | null;
  readonly revisionBefore: number;
  readonly revisionAfter: number;
}

export interface AgentAcceptedMutationLedgerV1 {
  readonly version: typeof AGENT_RUN_PROCEDURE_RECORDER_VERSION;
  readonly entries: readonly AgentAcceptedMutationLedgerEntryV1[];
  /** True once an accepted mutation could not be retained; exports must refuse. */
  readonly overflowed: boolean;
}

export const EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1: AgentAcceptedMutationLedgerV1 =
  Object.freeze({
    version: AGENT_RUN_PROCEDURE_RECORDER_VERSION,
    entries: Object.freeze([]),
    overflowed: false,
  });

export type AgentRunProcedureRecorderRefusalV1 =
  | 'no-accepted-mutations'
  | 'unproven-mutation'
  | 'tool-not-expressible-in-v3'
  | 'argument-not-expressible-in-v3'
  | 'spatial-or-authority-bearing-step'
  | 'target-not-symbolizable'
  | 'exceeds-v3-limits'
  | 'ledger-malformed';

/** Closed local copy for every refusal; never model text. */
export const AGENT_RUN_PROCEDURE_RECORDER_REFUSAL_COPY: Readonly<
  Record<AgentRunProcedureRecorderRefusalV1, string>
> = Object.freeze({
  'no-accepted-mutations':
    'This run has no accepted, proven local edits to save as a procedure.',
  'unproven-mutation':
    'An accepted edit lacks its exact one-revision proof, so no procedure was produced.',
  'tool-not-expressible-in-v3':
    'An accepted edit uses a tool the Procedure V3 language cannot express, so no partial procedure was produced.',
  'argument-not-expressible-in-v3':
    'An accepted edit carries arguments the Procedure V3 grammar cannot express, so no partial procedure was produced.',
  'spatial-or-authority-bearing-step':
    'An accepted edit is spatial or authority-bearing and can never enter an exportable procedure.',
  'target-not-symbolizable':
    'An accepted edit’s target could not be reduced to a symbolic layer role, so no procedure was produced.',
  'exceeds-v3-limits':
    'The recorded run does not fit within the Procedure V3 review limits, so no procedure was produced.',
  'ledger-malformed':
    'The in-tab record of accepted edits is incomplete or inconsistent for this run, so no procedure was produced.',
});

export type AgentRunProcedureRecordingV1 =
  | Readonly<{
      readonly status: 'recorded';
      /** The parsed (grammar-admitted) V3 document; symbolic roles only. */
      readonly document: AgentProcedureV3;
      /** Deterministic canonical JSON; identical ledgers are byte-identical. */
      readonly canonicalJson: string;
      readonly stepCount: number;
      readonly roleCount: number;
    }>
  | Readonly<{
      readonly status: 'refused';
      readonly reason: AgentRunProcedureRecorderRefusalV1;
    }>;

function refuse(
  reason: AgentRunProcedureRecorderRefusalV1,
): AgentRunProcedureRecordingV1 {
  return Object.freeze({ status: 'refused' as const, reason });
}
function frozen<T>(items: readonly T[]): readonly T[] {
  return Object.freeze([...items]);
}
function plainRecord(value: unknown): Record<string, unknown> | null {
  try {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype &&
        Object.getPrototypeOf(value) !== null) ||
      Object.getOwnPropertySymbols(value).length !== 0
    )
      return null;
    const names = Object.getOwnPropertyNames(value);
    for (let index = 0; index < names.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, names[index]!);
      if (!descriptor || !descriptor.enumerable || !OWN.call(descriptor, 'value'))
        return null;
    }
    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}
function revision(value: unknown): number | null {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 2 ** 31 - 1
    ? value
    : null;
}
function detachedArgsCopy(
  value: unknown,
): Readonly<Record<string, unknown>> | null {
  const source = plainRecord(value);
  if (!source) return null;
  const output: Record<string, unknown> = {};
  const names = Object.getOwnPropertyNames(source);
  for (let index = 0; index < names.length; index += 1)
    output[names[index]!] = source[names[index]!];
  return Object.freeze(output);
}

/**
 * Local-only target description at acceptance time: the positional handle is
 * resolved against the exact observed document (the same revision the commit
 * was proven against), so distinct handles across turns still group by the
 * true local layer identity. Any uncertainty yields `null`, which a later
 * export refuses as `target-not-symbolizable` rather than guessing.
 */
export function describeAcceptedMutationTargetV1(
  document: unknown,
  handle: unknown,
  revisionBefore: number,
): AgentAcceptedMutationTargetV1 | null {
  try {
    if (typeof handle !== 'string' || !HANDLE.test(handle)) return null;
    const source = document as {
      readonly revision?: unknown;
      readonly layers?: unknown;
    };
    if (revision(source.revision) !== revisionBefore) return null;
    if (!Array.isArray(source.layers)) return null;
    const layer: unknown = source.layers[Number(handle.slice('layer-'.length)) - 1];
    if (!layer || typeof layer !== 'object') return null;
    const layerId = (layer as { readonly id?: unknown }).id;
    const layerType = (layer as { readonly type?: unknown }).type;
    if (
      typeof layerId !== 'string' ||
      layerId.length === 0 ||
      layerId.length > 512 ||
      typeof layerType !== 'string' ||
      !LAYER_TYPES.has(layerType)
    )
      return null;
    return Object.freeze({
      layerId,
      layerType: layerType as AgentAcceptedMutationTargetTypeV1,
    });
  } catch {
    return null;
  }
}

/**
 * Pure append for one accepted, committed mutation. It never throws and never
 * truncates: once the cap is reached the ledger is poisoned (`overflowed`) so
 * an export refuses instead of emitting a partial procedure.
 */
export function recordAcceptedAgentMutationV1(
  ledger: AgentAcceptedMutationLedgerV1,
  accepted: Readonly<{
    readonly tool: string;
    readonly args: Readonly<Record<string, unknown>>;
    /** The exact observed document the mutation was proven against. */
    readonly document: unknown;
    readonly revisionBefore: number;
    readonly revisionAfter: number;
  }>,
): AgentAcceptedMutationLedgerV1 {
  if (ledger.overflowed) return ledger;
  if (ledger.entries.length >= MAX_AGENT_RUN_PROCEDURE_LEDGER_ENTRIES)
    return Object.freeze({
      version: AGENT_RUN_PROCEDURE_RECORDER_VERSION,
      entries: ledger.entries,
      overflowed: true,
    });
  const args = detachedArgsCopy(accepted.args);
  const revisionBefore = revision(accepted.revisionBefore);
  const revisionAfter = revision(accepted.revisionAfter);
  if (
    typeof accepted.tool !== 'string' ||
    !args ||
    revisionBefore === null ||
    revisionAfter === null
  )
    // An undescribable acceptance still consumed authority; poison the ledger
    // rather than dropping the step or guessing at its content.
    return Object.freeze({
      version: AGENT_RUN_PROCEDURE_RECORDER_VERSION,
      entries: ledger.entries,
      overflowed: true,
    });
  const entry: AgentAcceptedMutationLedgerEntryV1 = Object.freeze({
    tool: accepted.tool,
    args,
    target:
      accepted.tool === EXPRESSIBLE_TOOL
        ? describeAcceptedMutationTargetV1(
            accepted.document,
            args.layer,
            revisionBefore,
          )
        : null,
    revisionBefore,
    revisionAfter,
  });
  return Object.freeze({
    version: AGENT_RUN_PROCEDURE_RECORDER_VERSION,
    entries: frozen([...ledger.entries, entry]),
    overflowed: false,
  });
}

function ledgerShape(value: unknown): AgentAcceptedMutationLedgerV1 | null {
  const source = plainRecord(value);
  if (!source) return null;
  const candidate = source as Partial<AgentAcceptedMutationLedgerV1>;
  if (
    candidate.version !== AGENT_RUN_PROCEDURE_RECORDER_VERSION ||
    typeof candidate.overflowed !== 'boolean' ||
    !Array.isArray(candidate.entries)
  )
    return null;
  return candidate as AgentAcceptedMutationLedgerV1;
}

interface ValidatedStep {
  readonly roleOrdinal: number;
  readonly args: Readonly<{
    readonly visible?: boolean;
    readonly opacityBps?: number;
    readonly blendMode?: string;
  }>;
}

function stepTitle(index: number, args: ValidatedStep['args']): string {
  const parts: string[] = [];
  if (args.visible !== undefined) parts.push('visibility');
  if (args.opacityBps !== undefined) parts.push('opacity');
  if (args.blendMode !== undefined) parts.push('blend mode');
  return `Step ${index + 1}: Set ${parts.join(' and ')}`;
}

/**
 * All-or-nothing emission. `mutationsUsed` is the run's consumed
 * mutation-authority count: when the ledger does not account for every unit
 * (an uncertain commit, a hydrated resume, a poisoned append), the export
 * refuses instead of emitting a procedure that silently omits a step.
 */
export function recordAgentRunProcedureV1(
  ledger: AgentAcceptedMutationLedgerV1 | unknown,
  options: Readonly<{ readonly mutationsUsed: number }>,
): AgentRunProcedureRecordingV1 {
  try {
    const record = ledgerShape(ledger);
    if (!record) return refuse('ledger-malformed');
    if (record.overflowed) return refuse('ledger-malformed');
    const entries = record.entries;
    if (entries.length === 0) return refuse('no-accepted-mutations');
    if (
      !Number.isSafeInteger(options.mutationsUsed) ||
      options.mutationsUsed < 0 ||
      entries.length !== options.mutationsUsed
    )
      return refuse('ledger-malformed');
    if (entries.length > MAX_AGENT_RUN_PROCEDURE_V3_MUTATIONS)
      return refuse('exceeds-v3-limits');

    const roleOrdinalsByLayerId = new Map<string, number>();
    const roleTypes: AgentAcceptedMutationTargetTypeV1[] = [];
    const steps: ValidatedStep[] = [];
    for (let index = 0; index < entries.length; index += 1) {
      const entry = plainRecord(entries[index]) as
        | AgentAcceptedMutationLedgerEntryV1
        | null;
      if (
        !entry ||
        typeof entry.tool !== 'string' ||
        revision(entry.revisionBefore) === null ||
        revision(entry.revisionAfter) === null
      )
        return refuse('ledger-malformed');
      if (SPATIAL_OR_AUTHORITY_TOOLS.has(entry.tool))
        return refuse('spatial-or-authority-bearing-step');
      if (entry.tool !== EXPRESSIBLE_TOOL)
        return KNOWN_INEXPRESSIBLE_TOOLS.has(entry.tool)
          ? refuse('tool-not-expressible-in-v3')
          : refuse('ledger-malformed');
      if (entry.revisionAfter !== entry.revisionBefore + 1)
        return refuse('unproven-mutation');
      if (
        index > 0 &&
        entry.revisionBefore !== entries[index - 1]!.revisionAfter
      )
        return refuse('ledger-malformed');
      // Revalidate the verbatim arguments through the same closed grammar the
      // run accepted them with; V3's blend-mode and basis-point vocabularies
      // are the same closed sets, so a parse here proves V3 expressibility.
      const parsed = parseAgentSetLayerPropertiesV1(entry.args);
      if (!parsed) return refuse('argument-not-expressible-in-v3');
      const target = entry.target;
      if (
        !target ||
        typeof target.layerId !== 'string' ||
        target.layerId.length === 0 ||
        !LAYER_TYPES.has(target.layerType)
      )
        return refuse('target-not-symbolizable');
      let roleOrdinal = roleOrdinalsByLayerId.get(target.layerId);
      if (roleOrdinal === undefined) {
        roleOrdinal = roleTypes.length;
        roleOrdinalsByLayerId.set(target.layerId, roleOrdinal);
        roleTypes.push(target.layerType);
      } else if (roleTypes[roleOrdinal] !== target.layerType)
        // One local identity with two observed types is not one bindable role.
        return refuse('target-not-symbolizable');
      steps.push({
        roleOrdinal,
        args: Object.freeze({
          ...(parsed.visible !== undefined ? { visible: parsed.visible } : {}),
          ...(parsed.opacityBps !== undefined
            ? { opacityBps: parsed.opacityBps }
            : {}),
          ...(parsed.blendMode !== undefined
            ? { blendMode: parsed.blendMode }
            : {}),
        }),
      });
    }

    // Closed local title templates only; the goal the user typed is private
    // and never enters an exportable document.
    const stepCount = steps.length;
    const roleCount = roleTypes.length;
    const title = `Recorded Agent Run: ${stepCount} layer property ${
      stepCount === 1 ? 'step' : 'steps'
    } on ${roleCount} ${roleCount === 1 ? 'layer' : 'layers'}`;
    // Every object below is freshly constructed: both the V3 admission parser
    // and the canonical serializer reject aliased (repeated) objects.
    const built = {
      version: AGENT_PROCEDURE_V3_VERSION,
      title,
      policy: {
        review: 'after-every-mutation',
        assertionFailure: 'stop-for-review',
      },
      roles: roleTypes.map((layerType, index) => ({
        key: `role-${index + 1}`,
        label: `Target layer ${index + 1}`,
        accepts: [layerType],
      })),
      targetSets: [],
      body: steps.map((step, index) => ({
        kind: 'call',
        id: `step-${index + 1}`,
        title: stepTitle(index, step.args),
        tool: EXPRESSIBLE_TOOL,
        target: { kind: 'role', role: `role-${step.roleOrdinal + 1}` },
        args: { ...step.args },
      })),
    };
    // Final fail-closed gate: the emitted document must be literally what the
    // real V3 parser accepts. The closed templates above keep this reachable
    // only through a cap regression, hence the limits refusal.
    const document = parseAgentProcedureV3(built);
    if (!document) return refuse('exceeds-v3-limits');
    const canonicalJson = canonicalStableJson(built);
    return Object.freeze({
      status: 'recorded' as const,
      document,
      canonicalJson,
      stepCount,
      roleCount,
    });
  } catch {
    return refuse('ledger-malformed');
  }
}
