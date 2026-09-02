import type { Document } from '@/model/Document';
import { commandPublishedForDocument, type DocumentCommitWitness } from '@/state/editorStore';
import type { Command, HistoryState } from '@/state/history';
import { isExactAgentCommitWitnessV1 } from '@/lib/automation/agent/execution/agentCommitWitness';

export type AgentCheckedLocalInvariantKindV1 = 'set-layer-opacity' | 'set-layer-visibility' | 'set-effect-enabled';
export type AgentCheckedLocalInvariantFailureV1 = 'invalid-witness' | 'native-command-unproven' | 'document-successor-mismatch' | 'undo-unavailable' | 'semantic-noop-or-mismatch' | 'target-drift' | 'effect-drift' | 'already-consumed';
export type AgentCheckedLocalInvariantProofV1 = Readonly<{ outcome: 'proven'; kind: AgentCheckedLocalInvariantKindV1; revisionAfter: number }> | Readonly<{ outcome: 'attention-required'; kind: AgentCheckedLocalInvariantKindV1; reason: AgentCheckedLocalInvariantFailureV1 }>;
export interface AgentCheckedLocalInvariantCapabilityV1 { readonly __opaqueAgentCheckedLocalInvariant?: never }
export interface AgentCheckedLocalTargetV1 { readonly binding: string; readonly identity: object; readonly value: number | boolean; readonly effectBinding?: string; readonly effectIdentity?: object; }
interface Proof { readonly kind: AgentCheckedLocalInvariantKindV1; readonly before: Document; readonly plannedAfter: Document; readonly historyBefore: HistoryState; readonly target: AgentCheckedLocalTargetV1; readonly expectedValue: number | boolean; readonly label: string; }
const proofs = new WeakMap<AgentCheckedLocalInvariantCapabilityV1, Proof>();
const consumed = new WeakSet<AgentCheckedLocalInvariantCapabilityV1>();
const fail = (kind: AgentCheckedLocalInvariantKindV1, reason: AgentCheckedLocalInvariantFailureV1): AgentCheckedLocalInvariantProofV1 => Object.freeze({ outcome: 'attention-required', kind, reason });
const validBinding = (value: string | undefined) => typeof value === 'string' && /^[a-z0-9:_-]{1,96}$/iu.test(value);
function resolveBinding(document: Document, binding: string): { layer: Document['layers'][number]; effect?: Document['layers'][number]['effects'][number] } | null {
  const match = /^layer:(\d+)(?::effect:(\d+))?$/u.exec(binding); if (!match) return null;
  const layer = document.layers[Number(match[1])]; if (!layer) return null;
  if (match[2] === undefined) return { layer };
  const effect = layer.effects[Number(match[2])]; return effect ? { layer, effect } : null;
}
function exactKeys(a: object, b: object): boolean {
  try {
    if (Object.getOwnPropertySymbols(a).length !== 0 || Object.getOwnPropertySymbols(b).length !== 0) return false;
    const ak = Object.getOwnPropertyNames(a); const bk = Object.getOwnPropertyNames(b);
    if (ak.length !== bk.length || !ak.every((key) => bk.includes(key))) return false;
    return ak.every((key) => { const ad = Object.getOwnPropertyDescriptor(a, key); const bd = Object.getOwnPropertyDescriptor(b, key); return !!ad && !!bd && 'value' in ad && 'value' in bd && ad.enumerable === bd.enumerable; });
  } catch { return false; }
}
function sameOwnDataExcept(a: object, b: object, allowed: readonly string[]): boolean {
  if (!exactKeys(a, b)) return false;
  return Object.getOwnPropertyNames(a).every((key) => {
    if (allowed.includes(key)) return true;
    const ad = Object.getOwnPropertyDescriptor(a, key); const bd = Object.getOwnPropertyDescriptor(b, key);
    return !!ad && !!bd && 'value' in ad && 'value' in bd && ad.value === bd.value;
  });
}
function plannedDiffIsExact(kind: AgentCheckedLocalInvariantKindV1, before: Document, after: Document, binding: string, expected: number | boolean): boolean {
  const match = /^layer:(\d+)(?::effect:(\d+))?$/u.exec(binding);
  if (!match) return false;
  const layerIndex = Number(match[1]); const effectIndex = match[2] === undefined ? null : Number(match[2]);
  if (!Number.isSafeInteger(layerIndex) || layerIndex < 0 || before.layers.length !== after.layers.length) return false;
  if (!exactKeys(before, after) || !exactKeys(before.layers, after.layers)) return false;
  if (!sameOwnDataExcept(before, after, ['layers', 'revision'])) return false;
  for (let index = 0; index < before.layers.length; index += 1) {
    const prior = before.layers[index]; const next = after.layers[index]; if (!prior || !next) return false;
    if (index !== layerIndex) { if (prior !== next) return false; continue; }
    const allowed = kind === 'set-layer-opacity' ? 'opacity' : kind === 'set-layer-visibility' ? 'visible' : 'effects';
    if (!exactKeys(prior, next)) return false;
    if (!sameOwnDataExcept(prior, next, [allowed])) return false;
    if (kind === 'set-layer-opacity' && (!Number.isFinite(prior.opacity) || !Number.isFinite(next.opacity) || prior.opacity < 0 || prior.opacity > 1 || next.opacity < 0 || next.opacity > 1 || next.opacity !== expected || prior.opacity === next.opacity)) return false;
    if (kind === 'set-layer-visibility' && (next.visible !== expected || prior.visible === next.visible)) return false;
    if (kind === 'set-effect-enabled') {
      if (effectIndex === null || !prior.effects[effectIndex] || !next.effects[effectIndex] || prior.effects.length !== next.effects.length || !exactKeys(prior.effects, next.effects)) return false;
      for (let effect = 0; effect < prior.effects.length; effect += 1) {
        const beforeEffect = prior.effects[effect]; const afterEffect = next.effects[effect]; if (!beforeEffect || !afterEffect || !exactKeys(beforeEffect, afterEffect)) return false;
        if (effect !== effectIndex ? beforeEffect !== afterEffect : beforeEffect.enabled === afterEffect.enabled || afterEffect.enabled !== expected || !sameOwnDataExcept(beforeEffect, afterEffect, ['enabled'])) return false;
      }
    }
  }
  return true;
}

/** Mint before mutation. Snapshot all scalar/binding fields; never retain a caller-owned wrapper object. */
export function mintAgentCheckedLocalInvariantV1(input: Readonly<{ kind: AgentCheckedLocalInvariantKindV1; before: Document; plannedAfter: Document; historyBefore: HistoryState; target: AgentCheckedLocalTargetV1; expectedValue: number | boolean; label: string }>): AgentCheckedLocalInvariantCapabilityV1 | null {
  const boundBefore = resolveBinding(input.before, input.target.binding);
  const expectedValid = input.kind === 'set-layer-opacity' ? typeof input.expectedValue === 'number' && Number.isFinite(input.expectedValue) && input.expectedValue >= 0 && input.expectedValue <= 1 : typeof input.expectedValue === 'boolean';
  if (!boundBefore || !expectedValid || !validBinding(input.target.binding) || !validBinding(input.label) || (input.kind !== 'set-effect-enabled' && boundBefore.effect !== undefined) || input.target.identity !== (input.kind === 'set-effect-enabled' ? boundBefore.effect : boundBefore.layer) || input.plannedAfter === input.before || !plannedDiffIsExact(input.kind, input.before, input.plannedAfter, input.target.binding, input.expectedValue) || input.target.value === input.expectedValue || (input.kind === 'set-effect-enabled' && (!validBinding(input.target.effectBinding) || input.target.effectBinding !== input.target.binding || input.target.effectIdentity !== boundBefore.effect))) return null;
  const capability = Object.freeze(Object.create(null)) as AgentCheckedLocalInvariantCapabilityV1;
  const historyBefore = Object.freeze({ ...input.historyBefore, undoStack: Object.freeze([...input.historyBefore.undoStack]), redoStack: Object.freeze([...input.historyBefore.redoStack]) }) as HistoryState;
  proofs.set(capability, Object.freeze({ kind: input.kind, before: input.before, plannedAfter: input.plannedAfter, historyBefore, target: Object.freeze({ ...input.target }), expectedValue: input.expectedValue, label: input.label }));
  return capability;
}

/** Consume after the native mutation using its exact published successor and history transition. */
export function consumeAgentCheckedLocalInvariantV1(capability: AgentCheckedLocalInvariantCapabilityV1, input: Readonly<{ after: Document; published: Document | null; historyAfter: HistoryState; witness: DocumentCommitWitness | null | undefined; undoAvailable: boolean; command: Command | null; target: AgentCheckedLocalTargetV1 }>): AgentCheckedLocalInvariantProofV1 {
  const proof = proofs.get(capability);
  if (!proof || consumed.has(capability)) return fail(proof?.kind ?? 'set-layer-opacity', 'already-consumed');
  consumed.add(capability);
  if (!input.undoAvailable) return fail(proof.kind, 'undo-unavailable');
  if (input.after === proof.before || input.published !== input.after) return fail(proof.kind, 'document-successor-mismatch');
  if (!isExactAgentCommitWitnessV1({ witness: input.witness, before: proof.before, after: proof.plannedAfter, published: input.published, historyBefore: proof.historyBefore, historyAfter: input.historyAfter, label: proof.label }) || input.command !== commandPublishedForDocument(input.published)) return fail(proof.kind, 'native-command-unproven');
  const boundAfter = resolveBinding(input.after, proof.target.binding);
  if (!boundAfter || input.target.binding !== proof.target.binding || input.target.identity !== (proof.kind === 'set-effect-enabled' ? boundAfter.effect : boundAfter.layer)) return fail(proof.kind, 'target-drift');
  if (proof.kind === 'set-effect-enabled' && (input.target.effectBinding !== proof.target.effectBinding || input.target.effectIdentity !== boundAfter.effect)) return fail(proof.kind, 'effect-drift');
  if (input.target.value !== proof.expectedValue || input.target.value === proof.target.value) return fail(proof.kind, 'semantic-noop-or-mismatch');
  return Object.freeze({ outcome: 'proven', kind: proof.kind, revisionAfter: input.after.revision });
}
export const AGENT_RESIZE_CANVAS_CHECKED_LOCAL_STATUS_V1 = Object.freeze({ available: false, reason: 'Requires exact dimensions, resource budget, native command/history, revision, Undo, and current-document witnesses.' } as const);
