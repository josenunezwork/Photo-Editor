/**
 * Closed, review-only V2 procedure contract.  Roles are symbolic names: no
 * local layer identifiers, bindings, provider state, or spatial authority can
 * enter this import boundary.
 */
import { canonicalStableJson } from '@/lib/automation/agent/agentProtocolJson';
import { parseAgentImageInspectionRequestV1 } from '@/lib/automation/agent/agentImageInspectionProtocol';
import { AGENT_LAYER_BLEND_MODE_IDS, parseAgentSetLayerPropertiesV1 } from '@/lib/automation/agent/agentDocumentGraph';

export const AGENT_PROCEDURE_V2_VERSION = 'agent-procedure-v2' as const;
export const MAX_AGENT_PROCEDURE_V2_STEPS = 32;
export const MAX_AGENT_PROCEDURE_V2_MUTATIONS = 16;
export const MAX_AGENT_PROCEDURE_V2_JSON_BYTES = 262_144;
export const MAX_AGENT_PROCEDURE_V2_ROLES = 16;
const MAX_NODES = 8_192, MAX_TEXT = 131_072, MAX_REVISION = 2 ** 31 - 1;
const OWN = Object.prototype.hasOwnProperty;
const HASH = /^[a-f0-9]{64}$/;
const TEXT = /^[A-Za-z0-9][A-Za-z0-9 .:_-]{0,95}$/;
const ROLE = /^[a-z][a-z0-9-]{0,31}$/;
// These spellings look like local handles rather than durable symbolic names.
// Keep them out of both role keys and step identifiers so a reviewed procedure
// can never smuggle a concrete editor identity through its human-facing IR.
const LOCAL_IDENTITY = /^(?:layer|document|project|run|provider|call|action|user|account|handle|binding|local|identity)(?:[-_:](?:[a-z0-9]+))*$/i;
// A concrete handle is unsafe even when embedded in otherwise friendly copy
// (for example, “Use layer-1” or “hide-layer-1”). Boundaries deliberately keep
// names such as “layer-one” and “layer-1x” available as ordinary prose.
const NUMERIC_LOCAL_ID_PREFIX = '(?:layer|document|project|run|provider|call|action|user|account|handle|binding)';
// Editor objects created through `createId()` use crypto.randomUUID() and keep
// their family prefix.  These are concrete local identities just as much as
// the older numeric handles above. Keep the UUID alternative deliberately
// narrow: a normal phrase such as “layer-archive” remains valid, while a real
// `hide-layer-<uuid>` style token cannot be smuggled through copy or symbols.
const UUID_LOCAL_ID_PREFIX = '(?:layer|doc|document|group|adjustment|style|selection|action|run|provider|node|call)';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const CONCRETE_LOCAL_TOKEN = new RegExp(`(?:^|[^a-z0-9])(?:${NUMERIC_LOCAL_ID_PREFIX}-(?:0|[1-9][0-9]*)|${UUID_LOCAL_ID_PREFIX}-${UUID})(?![a-z0-9])`, 'iu');
const CONTROL = /[\u0000-\u001f\u007f-\u009f\p{Cf}\p{Cs}\p{Co}\p{Cn}]/u;
const LAYER_TYPE_ORDER = ['raster', 'text', 'group', 'adjustment'] as const;
const LAYER_TYPES = new Set<string>(LAYER_TYPE_ORDER);
const INSPECTION_SCOPES = new Set(['document', 'active-layer', 'selection']);
const INSPECTION_METRICS = new Set(['luminance-percentiles', 'channel-means', 'clipping', 'contrast', 'noise', 'edge-sharpness', 'alpha-coverage']);
const LAYER_BLEND_MODES = new Set<string>(AGENT_LAYER_BLEND_MODE_IDS);
const FORBIDDEN = new Set(['layer', 'handle', 'binding', 'local', 'identity', 'provider', 'file', 'script', 'spatial', 'authority', 'url', 'path', 'credential', 'token', 'secret', 'password', 'pixel', 'image', 'export', 'shell', 'browser', 'download', 'overwrite', 'then', 'tojson']);
type Parser = (value: unknown) => unknown | null;
type TargetRule = 'required' | 'forbidden' | 'from-args';
interface RegistryItem { readonly sideEffect: 'none' | 'mutation'; readonly target: TargetRule; readonly parser: Parser; readonly injectLayer: boolean; }
const entry = (sideEffect: RegistryItem['sideEffect'], target: TargetRule, parser: Parser, injectLayer = false): RegistryItem => Object.freeze({ sideEffect, target, parser, injectLayer });

export const AGENT_PROCEDURE_V2_REGISTRY = Object.freeze({
  'gimpshop.get_status': entry('none', 'forbidden', (value) => empty(value) ? {} : null),
  'gimpshop.inspect_image': entry('none', 'forbidden', parseAgentImageInspectionRequestV1),
  'gimpshop.set_layer_properties': entry('mutation', 'required', parseAgentSetLayerPropertiesV1, true),
});
export type AgentProcedureV2Tool = keyof typeof AGENT_PROCEDURE_V2_REGISTRY;
export interface AgentProcedureV2Role { readonly key: string; readonly label: string; readonly accepts: readonly ('raster' | 'text' | 'group' | 'adjustment')[]; }
export interface AgentProcedureV2Step { readonly id: string; readonly title: string; readonly tool: AgentProcedureV2Tool; readonly args: Readonly<Record<string, unknown>>; readonly target?: Readonly<{ readonly kind: 'layer-role'; readonly role: string }>; }
export interface AgentProcedureV2 { readonly version: typeof AGENT_PROCEDURE_V2_VERSION; readonly title: string; readonly roles: readonly AgentProcedureV2Role[]; readonly steps: readonly AgentProcedureV2Step[]; }
export interface AgentProcedureReceiptV2 { readonly code: 'executed'; readonly tool: 'gimpshop.set_layer_properties'; readonly step: string; readonly targetRole: string; readonly revisionBefore: number; readonly revisionAfter: number; readonly sideEffect: 'mutation'; }
export interface AgentProcedureCheckpointV2 { readonly version: typeof AGENT_PROCEDURE_V2_VERSION; readonly procedureDigest: string; readonly bindingDigest: string; readonly nextStep: number; readonly revision: number; readonly receipts: readonly AgentProcedureReceiptV2[]; }
export interface AgentProcedureReviewWitnessV2 { readonly procedureDigest: string; readonly bindingDigest: string; readonly previewDigest: string; readonly revision: number; readonly nextStep: number; }

function enumerableDataDescriptors(value: object): boolean {
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const keys = Object.getOwnPropertyNames(descriptors);
  for (let index = 0; index < keys.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(descriptors, keys[index]!);
    if (!descriptor || !OWN.call(descriptor, 'value')) return false;
    const property = descriptor.value as PropertyDescriptor;
    if (!property.enumerable || !OWN.call(property, 'value')) return false;
  }
  return true;
}
function containsString(items: readonly string[], expected: string): boolean {
  for (let index = 0; index < items.length; index += 1) if (items[index] === expected) return true;
  return false;
}
function record(value: unknown): Record<string, unknown> | null { if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length) return null; return enumerableDataDescriptors(value) ? value as Record<string, unknown> : null; }
/** Checkpoint/witness data is also produced by our null-prototype executor DTOs. */
function checkpointRecord(value: unknown): Record<string, unknown> | null { if (value === null || typeof value !== 'object' || Array.isArray(value)) return null; const prototype = Object.getPrototypeOf(value); if ((prototype !== Object.prototype && prototype !== null) || Object.getOwnPropertySymbols(value).length) return null; return enumerableDataDescriptors(value) ? value as Record<string, unknown> : null; }
function array(value: unknown, maximum: number, allowDetached = false): readonly unknown[] | null {
  const prototype = Array.isArray(value) ? Object.getPrototypeOf(value) : undefined;
  if (!Array.isArray(value) || (prototype !== Array.prototype && (!allowDetached || prototype !== null)) || value.length > maximum || Object.getOwnPropertySymbols(value).length) return null;
  // `length` is the one required non-enumerable own property of a normal array.
  // Everything else must be an enumerable data index, so getters, hidden fields,
  // thenables, toJSON hooks, subclasses and sparse arrays cannot cross admission.
  const names = Object.getOwnPropertyNames(value);
  if (names.length !== value.length + 1 || !containsString(names, 'length')) return null;
  const length = Object.getOwnPropertyDescriptor(value, 'length');
  if (!length || length.enumerable || length.configurable || !OWN.call(length, 'value') || length.value !== value.length) return null;
  const output = detachedArray<unknown>();
  for (let index = 0; index < value.length; index += 1) {
    const key = String(index), descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !OWN.call(descriptor, 'value')) return null;
    output[index] = descriptor.value;
  }
  return output;
}
/**
 * Do this before the first indexed write.  Detaching an ordinary `[]` only
 * after filling it leaves a narrow path for an inherited numeric setter to
 * observe or replace imported data.
 */
function detachedArray<T>(): T[] {
  const output: T[] = [];
  Object.setPrototypeOf(output, null);
  return output;
}
/** Detached arrays cannot acquire Array.prototype hooks after admission. */
function frozenArray<T>(items: readonly T[]): readonly T[] {
  const output = detachedArray<T>();
  for (let index = 0; index < items.length; index += 1) output[index] = items[index]!;
  return Object.freeze(output);
}
function empty(value: unknown): boolean { const candidate = record(value); return !!candidate && Object.keys(candidate).length === 0; }
function text(value: unknown): string | null { return typeof value === 'string' && value.length > 0 && value.length <= 96 && value === value.normalize('NFKC') && TEXT.test(value) && !CONTROL.test(value) && !CONCRETE_LOCAL_TOKEN.test(value) ? value : null; }
function isReservedIdentity(value: string): boolean { return LOCAL_IDENTITY.test(value) || CONCRETE_LOCAL_TOKEN.test(value); }
function roleKey(value: unknown): string | null { return typeof value === 'string' && ROLE.test(value) && !isReservedIdentity(value) ? value : null; }
function stepId(value: unknown): string | null { const parsed = text(value); return parsed && !isReservedIdentity(parsed) ? parsed : null; }
function forbiddenKey(key: string): boolean { const normalized = key.replace(/[^a-z0-9]/giu, '').toLowerCase(), words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/); if (FORBIDDEN.has(normalized)) return true; for (let index = 0; index < words.length; index += 1) if (words[index] && FORBIDDEN.has(words[index]!)) return true; const suffixes = ['layerid', 'documentid', 'projectid', 'runid', 'providerid', 'callid', 'actionid', 'userid', 'accountid']; for (let index = 0; index < suffixes.length; index += 1) if (normalized.endsWith(suffixes[index]!)) return true; return false; }
interface Budget { nodes: number; text: number; }
function sanitize(value: unknown, seen: WeakSet<object>, budget: Budget, depth = 0): unknown | null {
  if (++budget.nodes > MAX_NODES) return null;
  if (value === null || typeof value === 'boolean') return value;
  // Canonicalize negative zero before hashing. This makes the frozen IR and its
  // digest unambiguous even when callers pass a JavaScript object rather than JSON.
  if (typeof value === 'number' && Number.isFinite(value)) return Object.is(value, -0) ? 0 : value;
  if (typeof value === 'string') { budget.text += value.length; return value.length <= 2_000 && budget.text <= MAX_TEXT && value === value.normalize('NFKC') && !CONTROL.test(value) ? value : null; }
  if (depth >= 8 || value === null || typeof value !== 'object' || seen.has(value)) return null;
  seen.add(value);
  const values = array(value, 32);
  if (values) { const output = detachedArray<unknown>(); for (let index = 0; index < values.length; index += 1) { const item = values[index]; const parsed = sanitize(item, seen, budget, depth + 1); if (parsed === null && item !== null) return null; output[index] = parsed; } return frozenArray(output); }
  const source = record(value); if (!source || Object.keys(source).length > 32) return null;
  const output: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  const keys = Object.keys(source);
  for (let index = 0; index < keys.length; index += 1) { const key = keys[index]!; budget.text += key.length; if (key.length > 64 || budget.text > MAX_TEXT || CONTROL.test(key) || forbiddenKey(key) || key === '__proto__' || key === 'constructor' || key === 'prototype') return null; const parsed = sanitize(source[key], seen, budget, depth + 1); if (parsed === null && source[key] !== null) return null; output[key] = parsed; }
  return Object.freeze(output);
}
/**
 * V2 has already recursively materialized this data. Re-validating the small,
 * closed inspection vocabulary here avoids handing a detached V2 metric array
 * to a legacy parser which first copies it through an ordinary Array.
 */
function validateInspectionArgs(value: unknown): boolean {
  const source = checkpointRecord(value), metrics = source && array(source.metrics, INSPECTION_METRICS.size, true);
  if (!source || Object.keys(source).length !== 2 || !INSPECTION_SCOPES.has(source.scope as string) || !metrics?.length) return false;
  const seen = new Set<string>();
  for (let index = 0; index < metrics.length; index += 1) {
    const metric = metrics[index];
    if (typeof metric !== 'string' || !INSPECTION_METRICS.has(metric) || seen.has(metric)) return false;
    seen.add(metric);
  }
  return true;
}
function validateSetLayerPropertiesArgs(value: unknown): boolean {
  const source = checkpointRecord(value);
  if (!source) return false;
  const keys = Object.keys(source);
  if (keys.length < 1 || keys.length > 3) return false;
  let hasChange = false;
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index]!;
    if (key === 'visible') { if (typeof source.visible !== 'boolean') return false; hasChange = true; continue; }
    if (key === 'opacityBps') { if (typeof source.opacityBps !== 'number' || !Number.isSafeInteger(source.opacityBps) || source.opacityBps < 0 || source.opacityBps > 10_000) return false; hasChange = true; continue; }
    if (key === 'blendMode') { if (typeof source.blendMode !== 'string' || !LAYER_BLEND_MODES.has(source.blendMode)) return false; hasChange = true; continue; }
    return false;
  }
  return hasChange;
}
function validateWithFakeLayer(tool: AgentProcedureV2Tool, args: Readonly<Record<string, unknown>>, target: AgentProcedureV2Step['target']): boolean {
  const definition = AGENT_PROCEDURE_V2_REGISTRY[tool];
  if (definition.target === 'required' && !target) return false;
  if (definition.target === 'forbidden' && target) return false;
  if (tool === 'gimpshop.inspect_image') return validateInspectionArgs(args);
  if (tool === 'gimpshop.set_layer_properties') return validateSetLayerPropertiesArgs(args);
  // Closed V1 DTO parsers may require ordinary records; this shallow materialization
  // occurs only after the recursively-safe V2 representation has been frozen.
  const materialized = Object.freeze(definition.injectLayer && target ? { ...args, layer: 'layer-1' } : { ...args });
  return definition.parser(materialized) !== null;
}
function hasRole(roles: readonly AgentProcedureV2Role[], key: string): boolean { for (let index = 0; index < roles.length; index += 1) if (roles[index]!.key === key) return true; return false; }
function hasRoleCollision(roles: readonly AgentProcedureV2Role[], key: string, label: string): boolean { for (let index = 0; index < roles.length; index += 1) { const role = roles[index]!; if (role.key === key || role.label.toLocaleLowerCase('en-US') === label.toLocaleLowerCase('en-US')) return true; } return false; }
function hasStep(steps: readonly AgentProcedureV2Step[], id: string): boolean { for (let index = 0; index < steps.length; index += 1) if (steps[index]!.id === id) return true; return false; }
function allRolesReferenced(roles: readonly AgentProcedureV2Role[], steps: readonly AgentProcedureV2Step[]): boolean { for (let roleIndex = 0; roleIndex < roles.length; roleIndex += 1) { let found = false; for (let stepIndex = 0; stepIndex < steps.length; stepIndex += 1) if (steps[stepIndex]!.target?.role === roles[roleIndex]!.key) { found = true; break; } if (!found) return false; } return true; }

export function parseAgentProcedureV2(value: unknown): AgentProcedureV2 | null {
  try {
    const root = record(value), rawRoles = root && array(root.roles, MAX_AGENT_PROCEDURE_V2_ROLES), rawSteps = root && array(root.steps, MAX_AGENT_PROCEDURE_V2_STEPS);
    if (!root || Object.keys(root).length !== 4 || root.version !== AGENT_PROCEDURE_V2_VERSION || !rawRoles || rawRoles.length < 1 || !rawSteps || rawSteps.length < 1) return null;
    const title = text(root.title); if (!title) return null;
    const budget: Budget = { nodes: 0, text: title.length }, roles = detachedArray<AgentProcedureV2Role>(), seen = new WeakSet<object>();
    for (let roleIndex = 0; roleIndex < rawRoles.length; roleIndex += 1) { const rawRole = rawRoles[roleIndex]; if (typeof rawRole !== 'object' || rawRole === null || seen.has(rawRole)) return null; seen.add(rawRole); const source = record(rawRole), acceptsRaw = source && array(source.accepts, 4); if (!source || Object.keys(source).length !== 3 || !acceptsRaw || seen.has(source.accepts as object)) return null; seen.add(source.accepts as object); const key = roleKey(source.key), label = text(source.label); const accepted = new Set<'raster' | 'text' | 'group' | 'adjustment'>(); if (!key || !label || hasRoleCollision(roles, key, label)) return null; for (let acceptIndex = 0; acceptIndex < acceptsRaw.length; acceptIndex += 1) { const rawAccept = acceptsRaw[acceptIndex]; if (typeof rawAccept !== 'string' || !LAYER_TYPES.has(rawAccept) || accepted.has(rawAccept as 'raster' | 'text' | 'group' | 'adjustment')) return null; accepted.add(rawAccept as 'raster' | 'text' | 'group' | 'adjustment'); } const acceptsOutput = detachedArray<'raster' | 'text' | 'group' | 'adjustment'>(); for (let typeIndex = 0; typeIndex < LAYER_TYPE_ORDER.length; typeIndex += 1) { const type = LAYER_TYPE_ORDER[typeIndex]!; if (accepted.has(type)) acceptsOutput[acceptsOutput.length] = type; } const accepts = frozenArray(acceptsOutput); if (!accepts.length) return null; budget.text += key.length + label.length; if (budget.text > MAX_TEXT) return null; roles[roles.length] = Object.freeze({ key, label, accepts }); }
    const steps = detachedArray<AgentProcedureV2Step>(); let mutations = 0;
    for (let rawStepIndex = 0; rawStepIndex < rawSteps.length; rawStepIndex += 1) { const rawStep = rawSteps[rawStepIndex]; if (typeof rawStep !== 'object' || rawStep === null || seen.has(rawStep)) return null; seen.add(rawStep); const source = record(rawStep); const sourceKeys = source ? Object.keys(source) : []; let allowedStepKeys = !!source && OWN.call(source, 'id') && OWN.call(source, 'title') && OWN.call(source, 'tool') && OWN.call(source, 'args'); for (let keyIndex = 0; keyIndex < sourceKeys.length; keyIndex += 1) { const key = sourceKeys[keyIndex]!; if (key !== 'id' && key !== 'title' && key !== 'tool' && key !== 'args' && key !== 'target') allowedStepKeys = false; } if (!source || !allowedStepKeys) return null; const id = stepId(source.id), stepTitle = text(source.title), tool = typeof source.tool === 'string' && OWN.call(AGENT_PROCEDURE_V2_REGISTRY, source.tool) ? source.tool as AgentProcedureV2Tool : null; if (!id || !stepTitle || !tool || hasStep(steps, id)) return null; let target: AgentProcedureV2Step['target']; if (source.target !== undefined) { if (typeof source.target !== 'object' || source.target === null || seen.has(source.target)) return null; seen.add(source.target); const targetSource = record(source.target); const role = targetSource && Object.keys(targetSource).length === 2 && targetSource.kind === 'layer-role' ? roleKey(targetSource.role) : null; if (!role || !hasRole(roles, role)) return null; target = Object.freeze({ kind: 'layer-role' as const, role }); }
      budget.text += id.length + stepTitle.length + tool.length; if (budget.text > MAX_TEXT) return null;
      const args = sanitize(source.args, seen, budget); if (!args || Array.isArray(args) || !validateWithFakeLayer(tool, args as Readonly<Record<string, unknown>>, target)) return null;
      if (AGENT_PROCEDURE_V2_REGISTRY[tool].sideEffect === 'mutation') mutations += 1;
      steps[steps.length] = Object.freeze({ id, title: stepTitle, tool, args: args as Readonly<Record<string, unknown>>, ...(target ? { target } : {}) });
    }
    if (mutations > MAX_AGENT_PROCEDURE_V2_MUTATIONS || !allRolesReferenced(roles, steps)) return null;
    const procedure = Object.freeze({ version: AGENT_PROCEDURE_V2_VERSION, title, roles: frozenArray(roles), steps: frozenArray(steps) });
    return new TextEncoder().encode(canonicalStableJson(procedure)).byteLength <= MAX_AGENT_PROCEDURE_V2_JSON_BYTES ? procedure : null;
  } catch { return null; }
}
async function defaultSha256(canonical: string): Promise<string> { if (!globalThis.crypto?.subtle) throw new Error('WebCrypto SHA-256 is unavailable.'); const value = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical))); let output = ''; for (let index = 0; index < value.length; index += 1) output += value[index]!.toString(16).padStart(2, '0'); return output; }
export async function digestAgentProcedureV2(procedure: AgentProcedureV2, sha256: (canonical: string) => Promise<string> = defaultSha256): Promise<string> { const digest = await sha256(canonicalStableJson(procedure)); if (!HASH.test(digest)) throw new Error('Agent procedure digest is invalid.'); return digest; }
function receipt(value: unknown, procedure: AgentProcedureV2): AgentProcedureReceiptV2 | null { const source = checkpointRecord(value); const before = source?.revisionBefore, after = source?.revisionAfter, targetRole = roleKey(source?.targetRole), stepIdValue = stepId(source?.step); if (!source || Object.keys(source).length !== 7 || source.code !== 'executed' || source.sideEffect !== 'mutation' || source.tool !== 'gimpshop.set_layer_properties' || !stepIdValue || !targetRole || typeof before !== 'number' || typeof after !== 'number' || !Number.isSafeInteger(before) || !Number.isSafeInteger(after) || before < 0 || after < 0 || before > MAX_REVISION || after > MAX_REVISION) return null; let step: AgentProcedureV2Step | undefined; for (let index = 0; index < procedure.steps.length; index += 1) { const candidate = procedure.steps[index]!; if (candidate.id === stepIdValue && candidate.tool === source.tool) { step = candidate; break; } } if (!step || step.target?.role !== targetRole) return null; return Object.freeze({ code: 'executed', tool: 'gimpshop.set_layer_properties', step: step.id, targetRole, revisionBefore: before, revisionAfter: after, sideEffect: 'mutation' as const }); }
export function parseAgentProcedureCheckpointV2(value: unknown, procedure: AgentProcedureV2, procedureDigest: string, expectedBindingDigest: string): AgentProcedureCheckpointV2 | null { try { const source = checkpointRecord(value), receiptsRaw = source && array(source.receipts, MAX_AGENT_PROCEDURE_V2_MUTATIONS, true), nextStep = source?.nextStep, finalRevision = source?.revision; if (!source || Object.keys(source).length !== 6 || source.version !== AGENT_PROCEDURE_V2_VERSION || source.procedureDigest !== procedureDigest || source.bindingDigest !== expectedBindingDigest || !HASH.test(procedureDigest) || !HASH.test(expectedBindingDigest) || typeof nextStep !== 'number' || !Number.isSafeInteger(nextStep) || nextStep < 1 || nextStep > procedure.steps.length || typeof finalRevision !== 'number' || !Number.isSafeInteger(finalRevision) || finalRevision < 0 || finalRevision > MAX_REVISION || !receiptsRaw || !receiptsRaw.length) return null; const receipts = detachedArray<AgentProcedureReceiptV2>(); let index = 0, revision: number | undefined; for (let receiptIndex = 0; receiptIndex < receiptsRaw.length; receiptIndex += 1) { const parsed = receipt(receiptsRaw[receiptIndex], procedure); while (index < nextStep && AGENT_PROCEDURE_V2_REGISTRY[procedure.steps[index]!.tool].sideEffect === 'none') index += 1; const step = procedure.steps[index]; if (!parsed || !step || parsed.step !== step.id || parsed.tool !== step.tool || parsed.revisionAfter !== parsed.revisionBefore + 1 || (revision !== undefined && parsed.revisionBefore !== revision)) return null; revision = parsed.revisionAfter; receipts[receipts.length] = parsed; index += 1; } if (index !== nextStep || revision !== finalRevision) return null; return Object.freeze({ version: AGENT_PROCEDURE_V2_VERSION, procedureDigest, bindingDigest: expectedBindingDigest, nextStep, revision: finalRevision, receipts: frozenArray(receipts) }); } catch { return null; } }
export function parseAgentProcedureReviewWitnessV2(value: unknown, checkpoint: AgentProcedureCheckpointV2, expectedPreviewDigest: string): AgentProcedureReviewWitnessV2 | null { try { const source = checkpointRecord(value); return source && Object.keys(source).length === 5 && source.procedureDigest === checkpoint.procedureDigest && source.bindingDigest === checkpoint.bindingDigest && source.previewDigest === expectedPreviewDigest && HASH.test(expectedPreviewDigest) && source.revision === checkpoint.revision && source.nextStep === checkpoint.nextStep ? Object.freeze({ procedureDigest: checkpoint.procedureDigest, bindingDigest: checkpoint.bindingDigest, previewDigest: expectedPreviewDigest, revision: checkpoint.revision, nextStep: checkpoint.nextStep }) : null; } catch { return null; } }
