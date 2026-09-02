/**
 * Local-only bridge between a reviewed V2 procedure's symbolic roles and the
 * editor graph.  Nothing returned here names a document or layer.  The mapping
 * itself is held behind WeakMaps, so JSON, cloning and provider messages cannot
 * turn a role selection into executable authority.
 */
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { canonicalStableJson } from '@/lib/automation/agent/agentProtocolJson';
import { resolveAgentLayerHandleV1, type AgentLayerBindingV1 } from '@/lib/automation/agent/agentDocumentGraph';
import { executeAgentSetLayerPropertiesV1 } from '@/lib/automation/agent/layer/agentLayerExecution';
import type { AgentProcedureV2 } from './agentProcedureV2';

export const AGENT_PROCEDURE_ROLE_BINDING_V2 = 'agent-procedure-role-binding-v2' as const;
const HASH = /^[a-f0-9]{64}$/;
const MAX_LAYERS = 256;
type RoleType = 'raster' | 'text' | 'group' | 'adjustment';

export interface AgentProcedureRoleCandidateV2 { readonly token: string; readonly name: string; readonly reviewPath: string; readonly ordinal: number; readonly type: RoleType; readonly locked: boolean; }
export interface AgentProcedureRoleCandidateSessionV2 { readonly version: typeof AGENT_PROCEDURE_ROLE_BINDING_V2; readonly procedureDigest: string; readonly candidates: readonly AgentProcedureRoleCandidateV2[]; }
export interface AgentProcedureRoleAuthorityV2 { readonly version: typeof AGENT_PROCEDURE_ROLE_BINDING_V2; readonly procedureDigest: string; readonly bindingDigest: string; readonly revision: number; readonly documentEpoch: number; readonly generation: number; readonly roleCount: number; }
export interface AgentProcedureRoleMutationClaimV2 { readonly version: typeof AGENT_PROCEDURE_ROLE_BINDING_V2; readonly state: 'claimed'; }
export interface AgentProcedureRoleClaimExecutionV2 { readonly code: string; readonly revisionBefore?: number; readonly revisionAfter?: number; }
export type AgentProcedureRoleBindingResultV2 = Readonly<{ readonly ok: true; readonly authority: AgentProcedureRoleAuthorityV2 }> | Readonly<{ readonly ok: false; readonly reason: 'invalid-input' | 'selection-invalid' | 'binding-unavailable' }>;
export type AgentProcedureRoleResolutionV2 = Readonly<{ readonly ok: true; readonly role: string; readonly type: RoleType }> | Readonly<{ readonly ok: false; readonly reason: 'authority-invalid' | 'authority-revoked' | 'document-changed' | 'revision-changed' | 'epoch-changed' | 'target-invalid' }>;

interface CandidatePrivate { readonly document: Document; readonly procedure: AgentProcedureV2; readonly procedureDigest: string; readonly nonce: string; readonly epoch: number; readonly byToken: ReadonlyMap<string, Layer>; consumed: boolean; }
interface AuthorityPrivate { readonly document: Document; readonly documentId: string; readonly procedureDigest: string; readonly nonce: string; readonly pairs: ReadonlyMap<string, Readonly<{ id: string; type: RoleType; layer: Layer }>>; readonly revision: number; readonly epoch: number; readonly generation: number; revoked: boolean; claimed: boolean; }
interface ClaimPrivate { readonly authority: object; readonly role: string; readonly pair: Readonly<{ id: string; type: RoleType; layer: Layer }>; readonly successorGeneration: number; completed: boolean; launched: boolean; committed: boolean; }
const candidates = new WeakMap<object, CandidatePrivate>();
const authorities = new WeakMap<object, AuthorityPrivate>();
const claims = new WeakMap<object, ClaimPrivate>();
let generationCounter = 0;
const freeze = <T>(value: T): Readonly<T> => { if (value && typeof value === 'object') Object.freeze(value); return value; };
const nullObject = <T extends Record<string, unknown>>(values: T): Readonly<T> => freeze(Object.assign(Object.create(null) as T, values));
const data = (value: object, key: string): unknown => { const descriptor = Object.getOwnPropertyDescriptor(value, key); return descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value') ? descriptor.value : undefined; };
function denseLayers(value: unknown): Layer[] | null { if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Array.prototype || !Array.isArray(value)) return null; const rawLength = data(value, 'length'); if (typeof rawLength !== 'number' || !Number.isSafeInteger(rawLength) || rawLength < 0 || rawLength > MAX_LAYERS) return null; const length = rawLength, output: Layer[] = [], ids = new Set<string>(); Object.setPrototypeOf(output, null); for (let index = 0; index < length; index += 1) { const layer = data(value, String(index)); if (!layer || typeof layer !== 'object' || Object.getPrototypeOf(layer) !== Object.prototype) return null; const id = data(layer, 'id'), name = data(layer, 'name'), type = data(layer, 'type'), locked = data(layer, 'locked'); if (typeof id !== 'string' || id.length < 1 || id.length > 160 || ids.has(id) || typeof name !== 'string' || name.length > 4096 || (type !== 'raster' && type !== 'group' && type !== 'adjustment') || typeof locked !== 'boolean') return null; ids.add(id); output[index] = layer as Layer; } return output; }
const typeOf = (layer: Layer): RoleType | null => data(layer, 'type') === 'raster' ? (data(layer, 'text') ? 'text' : 'raster') : data(layer, 'type') === 'group' || data(layer, 'type') === 'adjustment' ? data(layer, 'type') as RoleType : null;
const validDocument = (document: unknown): document is Document => !!document && typeof document === 'object' && Object.getPrototypeOf(document) === Object.prototype && typeof data(document, 'id') === 'string' && Number.isSafeInteger(data(document, 'revision')) && (data(document, 'revision') as number) >= 0 && denseLayers(data(document, 'layers')) !== null;
function layerIndex(layers: readonly Layer[], id: string, exact?: Layer): number { for (let index = 0; index < layers.length; index += 1) { const layer = layers[index]!; if (data(layer, 'id') === id && (!exact || layer === exact)) return index; } return -1; }
function displayName(value: string): string | null { let normalized = value.normalize('NFKC'); if (/[\u0000-\u001f\u007f-\u009f\p{Cf}\p{Cs}\p{Co}\p{Cn}]/u.test(normalized)) return null; normalized = normalized.replace(/\blayer-\d+\b/giu, '[layer]').replace(/\b[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\b/giu, '[private id]'); return normalized.length <= 96 ? normalized : `${normalized.slice(0, 95)}…`; }
function candidatePaths(layers: readonly Layer[]): readonly string[] | null {
  const paths: string[] = []; Object.setPrototypeOf(paths, null);
  for (let index = 0; index < layers.length; index += 1) {
    const chain: string[] = [], seen = new Set<string>(); Object.setPrototypeOf(chain, null); let current: Layer | null = layers[index]!;
    while (current) { const id = data(current, 'id'), rawName = data(current, 'name'), parentId = data(current, 'parentId'), name = typeof rawName === 'string' ? displayName(rawName) : null; if (typeof id !== 'string' || !name || (parentId !== null && typeof parentId !== 'string') || seen.has(id)) return null; seen.add(id); chain[chain.length] = name; if (parentId === null) { current = null; } else { const parentIndex = layerIndex(layers, parentId); if (parentIndex < 0) return null; current = layers[parentIndex]!; } }
    let path = ''; for (let part = chain.length - 1; part >= 0; part -= 1) path += `${path ? ' / ' : 'Root / '}${chain[part]!}`; if (path.length > 512) return null; paths[index] = path;
  }
  return paths;
}
const sha = async (text: string): Promise<string> => { const bytes = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))); let output = ''; for (let index = 0; index < bytes.length; index += 1) output += bytes[index]!.toString(16).padStart(2, '0'); return output; };
const bindingFailure = (reason: 'invalid-input' | 'selection-invalid' | 'binding-unavailable'): AgentProcedureRoleBindingResultV2 => nullObject({ ok: false as const, reason });
const resolutionFailure = (reason: 'authority-invalid' | 'authority-revoked' | 'document-changed' | 'revision-changed' | 'epoch-changed' | 'target-invalid'): AgentProcedureRoleResolutionV2 => nullObject({ ok: false as const, reason });
function selectionRecord(value: unknown): Record<string, unknown> | null { if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length) return null; const keys = Object.keys(value); for (let index = 0; index < keys.length; index += 1) { const descriptor = Object.getOwnPropertyDescriptor(value, keys[index]!); if (!descriptor || !descriptor.enumerable || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) return null; } return value as Record<string, unknown>; }
function digestInput(procedureDigest: string, nonce: string, pairs: readonly { role: string; id: string }[]): string { return canonicalStableJson({ version: AGENT_PROCEDURE_ROLE_BINDING_V2, procedureDigest, nonce, pairs }); }
function nonce(): string | null { try { if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID(); const bytes = new Uint8Array(24); globalThis.crypto.getRandomValues(bytes); let output = ''; for (let index = 0; index < bytes.length; index += 1) output += bytes[index]!.toString(16).padStart(2, '0'); return output; } catch { return null; } }

function createCandidate(document: Document | unknown, procedure: AgentProcedureV2, procedureDigest: string, documentEpoch: number, suppliedNonce?: string): AgentProcedureRoleCandidateSessionV2 | null {
  try {
    const secretNonce = suppliedNonce ?? nonce();
    if (!validDocument(document) || !HASH.test(procedureDigest) || !Number.isSafeInteger(documentEpoch) || documentEpoch < 0 || typeof secretNonce !== 'string' || secretNonce.length < 16 || secretNonce.length > 256) return null;
    const layers = denseLayers(data(document, 'layers')), paths = layers && candidatePaths(layers); if (!layers || !paths) return null; const byToken = new Map<string, Layer>(), list: AgentProcedureRoleCandidateV2[] = []; Object.setPrototypeOf(list, null);
    for (let index = 0; index < layers.length; index += 1) { const layer = layers[index]!, type = typeOf(layer), id = data(layer, 'id'), rawName = data(layer, 'name'), name = typeof rawName === 'string' ? displayName(rawName) : null, locked = data(layer, 'locked'), reviewPath = paths[index]!; if (!type || typeof id !== 'string' || !name || typeof locked !== 'boolean') return null; let ordinal = 0; for (let prior = 0; prior <= index; prior += 1) { const candidate = layers[prior]!, candidateType = typeOf(candidate), candidateRawName = data(candidate, 'name'), candidateName = typeof candidateRawName === 'string' ? displayName(candidateRawName) : null; if (candidateName === name && candidateType === type && paths[prior] === reviewPath) ordinal += 1; } const token = `candidate-${index + 1}`; byToken.set(token, layer); list[index] = nullObject({ token, name, reviewPath, ordinal, type, locked }); }
    const output = nullObject({ version: AGENT_PROCEDURE_ROLE_BINDING_V2, procedureDigest, candidates: freeze(list) });
    candidates.set(output, { document, procedure, procedureDigest, nonce: secretNonce, byToken, epoch: documentEpoch, consumed: false });
    return output;
  } catch { return null; }
}
export function createAgentProcedureRoleCandidateSessionV2(document: Document | unknown, procedure: AgentProcedureV2, procedureDigest: string, documentEpoch: number): AgentProcedureRoleCandidateSessionV2 | null { return createCandidate(document, procedure, procedureDigest, documentEpoch); }
/** Deterministic fixture seam; production call sites must use the public creator above. */
export function createAgentProcedureRoleCandidateSessionForTestV2(document: Document | unknown, procedure: AgentProcedureV2, procedureDigest: string, documentEpoch: number, deterministicNonce: string): AgentProcedureRoleCandidateSessionV2 | null { return createCandidate(document, procedure, procedureDigest, documentEpoch, deterministicNonce); }
/** Local lifecycle fence for rebind, clear, and unmount. It never restores a session. */
export function revokeAgentProcedureRoleCandidateSessionV2(session: AgentProcedureRoleCandidateSessionV2 | unknown): boolean { try { const secret = candidates.get(session as object); if (!secret || secret.consumed) return false; secret.consumed = true; return true; } catch { return false; } }

export async function confirmAgentProcedureRoleBindingV2(session: AgentProcedureRoleCandidateSessionV2 | unknown, selections: unknown, options: Readonly<{ getSnapshot: () => Readonly<{ document: Document; documentEpoch: number }> }>): Promise<AgentProcedureRoleBindingResultV2> {
  try {
    const secret = candidates.get(session as object), record = selectionRecord(selections);
    if (!secret || !record || secret.consumed) return bindingFailure('invalid-input');
    secret.consumed = true;
    const epoch = secret.epoch, initial = options.getSnapshot();
    if (!initial || initial.document !== secret.document || initial.documentEpoch !== epoch) return bindingFailure('invalid-input');
    const roles = secret.procedure.roles; let roleCount = 0, selectionsValid = true; for (let index = 0; index < roles.length; index += 1) { const role = roles[index]!; roleCount += 1; if (typeof record[role.key] !== 'string') selectionsValid = false; }
    if (Object.keys(record).length !== roleCount || !selectionsValid) return bindingFailure('selection-invalid');
    const used = new Set<string>(), pairs: { role: string; id: string }[] = [], privatePairs = new Map<string, { id: string; type: RoleType; layer: Layer }>(); Object.setPrototypeOf(pairs, null);
    for (let roleIndex = 0; roleIndex < roles.length; roleIndex += 1) { const role = roles[roleIndex]!;
      const token = record[role.key] as string, layer = secret.byToken.get(token), type = layer && typeOf(layer);
      // V2's initial mutation surface is set-properties: a locked layer is not
      // a valid release even if the procedure happens to inspect it first.
      let accepts = false; for (let index = 0; index < role.accepts.length; index += 1) if (role.accepts[index] === type) accepts = true;
      const id = layer && data(layer, 'id'), locked = layer && data(layer, 'locked'); if (!layer || !type || typeof id !== 'string' || used.has(token) || locked === true || !accepts) return bindingFailure('selection-invalid');
      used.add(token); pairs[pairs.length] = { role: role.key, id }; privatePairs.set(role.key, { id, type, layer });
    }
    const bindingDigest = await sha(digestInput(secret.procedureDigest, secret.nonce, pairs));
    const after = options.getSnapshot(); if (!after || after.document !== secret.document || after.documentEpoch !== epoch) return bindingFailure('binding-unavailable');
    if (!HASH.test(bindingDigest)) return bindingFailure('binding-unavailable');
    if (generationCounter >= Number.MAX_SAFE_INTEGER) return bindingFailure('binding-unavailable'); const generation = ++generationCounter;
    const authority = nullObject({ version: AGENT_PROCEDURE_ROLE_BINDING_V2, procedureDigest: secret.procedureDigest, bindingDigest, revision: secret.document.revision, documentEpoch: epoch, generation, roleCount: roles.length });
    authorities.set(authority, { document: secret.document, documentId: secret.document.id, procedureDigest: secret.procedureDigest, nonce: secret.nonce, pairs: privatePairs, revision: secret.document.revision, epoch, generation, revoked: false, claimed: false });
    return nullObject({ ok: true, authority });
  } catch { return bindingFailure('binding-unavailable'); }
}

/** Resolve locally; the result deliberately does not expose a layer id/handle. */
export function resolveAgentProcedureRoleV2(authority: AgentProcedureRoleAuthorityV2 | unknown, document: Document | unknown, role: string, documentEpoch: number, generation: number): AgentProcedureRoleResolutionV2 {
  try {
    const secret = authorities.get(authority as object);
    if (!secret) return resolutionFailure('authority-invalid');
    if (secret.revoked || secret.claimed || generation !== secret.generation) return resolutionFailure('authority-revoked');
    if (!validDocument(document) || document !== secret.document || document.id !== secret.documentId) return resolutionFailure('document-changed');
    if (document.revision !== secret.revision) return resolutionFailure('revision-changed');
    if (documentEpoch !== secret.epoch) return resolutionFailure('epoch-changed');
    const bound = secret.pairs.get(role);
    if (!bound) return resolutionFailure('target-invalid');
    const index = layerIndex(document.layers, bound.id), handle = index >= 0 ? `layer-${index + 1}` : '';
    const resolved = resolveAgentLayerHandleV1(document, { documentId: document.id, revision: document.revision, handle } satisfies AgentLayerBindingV1);
    const fresh = index >= 0 ? document.layers[index] : null;
    if (!resolved.ok || resolved.layerId !== bound.id || !fresh || fresh !== bound.layer || typeOf(fresh) !== bound.type) return resolutionFailure('target-invalid');
    return nullObject({ ok: true, role, type: bound.type });
  } catch { return resolutionFailure('target-invalid'); }
}

export function revokeAgentProcedureRoleAuthorityV2(authority: AgentProcedureRoleAuthorityV2 | unknown): boolean { try { const secret = authorities.get(authority as object); if (!secret) return false; secret.revoked = true; return true; } catch { return false; } }

/**
 * Reserves an opaque, one-shot local mutation claim.  Its successor generation
 * is allocated synchronously; the closed module-owned operation below is the
 * only path that can materialize the temporary V1 binding or mark it committed.
 */
export function claimAgentProcedureRoleMutationV2(authority: AgentProcedureRoleAuthorityV2 | unknown, document: Document | unknown, role: string, documentEpoch: number, generation: number): AgentProcedureRoleMutationClaimV2 | null {
  try { if (!resolveAgentProcedureRoleV2(authority, document, role, documentEpoch, generation).ok) return null; const secret = authorities.get(authority as object), pair = secret?.pairs.get(role); if (!secret || !pair || secret.claimed || generationCounter >= Number.MAX_SAFE_INTEGER) return null; const successorGeneration = ++generationCounter; secret.claimed = true; const claim = nullObject({ version: AGENT_PROCEDURE_ROLE_BINDING_V2, state: 'claimed' as const }); claims.set(claim, { authority: authority as object, role, pair, successorGeneration, completed: false, launched: false, committed: false }); return claim; } catch { return null; }
}
/** Closed mutation operation: no exported callback ever receives a local binding. */
export async function executeAgentProcedureRoleSetLayerPropertiesClaimV2(claim: AgentProcedureRoleMutationClaimV2 | unknown, document: Document | unknown, documentEpoch: number, generation: number, properties: unknown, options: Readonly<{ signal?: AbortSignal; assertActive?: () => boolean; onExactPublication?: (publication: import('@/lib/automation/agent/execution/agentExactStoreCommand').ExactAgentPublication) => void }> = {}): Promise<AgentProcedureRoleClaimExecutionV2 | null> {
  try {
    const privateClaim = claims.get(claim as object), secret = privateClaim && authorities.get(privateClaim.authority), pair = privateClaim?.pair; if (!privateClaim || privateClaim.completed || privateClaim.launched || !secret || !pair || !secret.claimed || !validDocument(document) || document !== secret.document || documentEpoch !== secret.epoch || generation !== secret.generation) return null;
    privateClaim.launched = true;
    const index = layerIndex(document.layers, pair.id, pair.layer), handle = index < 0 ? '' : `layer-${index + 1}`;
    const binding = freeze({ documentId: document.id, revision: document.revision, handle }) as AgentLayerBindingV1;
    const assertUnchanged = (): boolean => {
      const check = authorities.get(privateClaim.authority), next = validDocument(document) && layerIndex(document.layers, pair.id, pair.layer);
      return !!check && !check.revoked && check.claimed && check === secret && check.generation === generation && check.epoch === documentEpoch && document === secret.document && document.revision === secret.revision && next === index && resolveAgentLayerHandleV1(document, binding).ok;
    };
    const args = properties && typeof properties === 'object' && !Array.isArray(properties) ? Object.assign(Object.create(null), properties as Record<string, unknown>, { layer: binding.handle }) : null;
    if (!args) return null; const result = await executeAgentSetLayerPropertiesV1(binding, args, { expectedDocument: document, signal: options.signal, assertActive: () => !options.signal?.aborted && assertUnchanged() && (options.assertActive?.() ?? true), onExactPublication: options.onExactPublication }); const receipt = result.receipt;
    if (result.code === 'committed' && receipt && receipt.documentId === document.id && receipt.revisionBefore === document.revision && receipt.revisionAfter === document.revision + 1) privateClaim.committed = true;
    return nullObject({ code: result.code, ...(receipt ? { revisionBefore: receipt.revisionBefore, revisionAfter: receipt.revisionAfter } : {}) });
  } catch { return null; }
}

/** Completes exactly one claimed mutation; every failure leaves the predecessor revoked. */
export function completeAgentProcedureRoleMutationClaimV2(claim: AgentProcedureRoleMutationClaimV2 | unknown, nextDocument: Document | unknown, nextDocumentEpoch: number): AgentProcedureRoleBindingResultV2 {
  try {
    const privateClaim = claims.get(claim as object), previous = privateClaim && authorities.get(privateClaim.authority);
    if (!privateClaim || privateClaim.completed || !privateClaim.launched || !privateClaim.committed || !previous || !previous.claimed) return bindingFailure('selection-invalid');
    privateClaim.completed = true; previous.claimed = false; previous.revoked = true;
    if (!validDocument(nextDocument) || nextDocument.id !== previous.documentId || nextDocument.revision !== previous.revision + 1 || nextDocumentEpoch !== previous.epoch + 1) return bindingFailure('selection-invalid');
    const nextPairs = new Map<string, { id: string; type: RoleType; layer: Layer }>();
    previous.pairs.forEach((pair, role) => { const index = layerIndex(nextDocument.layers, pair.id); const layer = index >= 0 ? nextDocument.layers[index]! : null; if (layer && typeOf(layer) === pair.type) nextPairs.set(role, { id: pair.id, type: pair.type, layer }); }); if (nextPairs.size !== previous.pairs.size) return bindingFailure('selection-invalid');
    const oldPublic = privateClaim.authority as AgentProcedureRoleAuthorityV2; if (!HASH.test(oldPublic.bindingDigest)) return bindingFailure('binding-unavailable');
    const generation = privateClaim.successorGeneration;
    const successor = nullObject({ version: AGENT_PROCEDURE_ROLE_BINDING_V2, procedureDigest: previous.procedureDigest, bindingDigest: oldPublic.bindingDigest, revision: nextDocument.revision, documentEpoch: nextDocumentEpoch, generation, roleCount: previous.pairs.size });
    authorities.set(successor, { ...previous, document: nextDocument, pairs: nextPairs, revision: nextDocument.revision, epoch: nextDocumentEpoch, generation, revoked: false, claimed: false });
    return nullObject({ ok: true, authority: successor });
  } catch { return bindingFailure('binding-unavailable'); }
}
export function releaseAgentProcedureRoleMutationClaimV2(claim: AgentProcedureRoleMutationClaimV2 | unknown): boolean { try { const privateClaim = claims.get(claim as object), previous = privateClaim && authorities.get(privateClaim.authority); if (!privateClaim || privateClaim.completed || !previous) return false; privateClaim.completed = true; previous.claimed = false; previous.revoked = true; return true; } catch { return false; } }
