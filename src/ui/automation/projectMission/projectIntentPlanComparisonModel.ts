import { parseProjectIntentPlanV1, type ProjectIntentPlanV1 } from '@/lib/automation/project/projectIntentPlan';

/** A local comparison is descriptive only. It cannot approve, dispatch, or retain a plan. */
export type ProjectIntentPlanComparisonOrigin = { kind: 'generated-locally'; requestedOutcome: string } | { kind: 'imported-plan' };
export type ProjectIntentPlanComparisonOriginLabel = 'Local Companion Proposal' | 'Imported Plan';
export type ProjectIntentPlanComparisonOverall = 'identical' | 'changed';
export type ProjectIntentPlanComparisonReplayablePresence = 'added' | 'removed' | 'unchanged' | 'changed';
export type ProjectIntentPlanComparisonStepChange = 'added' | 'removed' | 'reordered' | 'same-position-details-changed';

type Lane = Readonly<{ addedCount: number; candidateCount: number; changed: boolean; currentCount: number; orderChanged: boolean; removedCount: number }>;
type StepChange = Readonly<{ change: ProjectIntentPlanComparisonStepChange; label: string }>;

export interface ProjectIntentPlanComparisonDraft {
  readonly candidateOrigin: ProjectIntentPlanComparisonOriginLabel;
  readonly comparisonId: number;
  readonly currentOrigin: ProjectIntentPlanComparisonOriginLabel;
  readonly metadata: Readonly<{ changed: boolean }>;
  readonly oneTime: Lane;
  readonly overall: ProjectIntentPlanComparisonOverall;
  readonly planningOnly: Lane;
  /** Private review references changed, without exposing their identifiers or text. */
  readonly reviewReferencesChanged: boolean;
  readonly replayable: Readonly<{ candidateStepCount: number; currentStepCount: number; presence: ProjectIntentPlanComparisonReplayablePresence; snapshotsChanged: boolean; stepChanges: ReadonlyArray<StepChange> }>;
  readonly capabilityGaps: Lane;
  readonly targets: Readonly<{ addedCount: number; candidateCount: number; changedCount: number; currentCount: number; orderChanged: boolean; removedCount: number; representativeChanged: boolean }>;
}
export interface ProjectIntentPlanComparisonPreparation { readonly draft: ProjectIntentPlanComparisonDraft | null; readonly errors: readonly string[]; }
export interface ProjectIntentPlanReplacementValidation { readonly candidate: ProjectIntentPlanV1 | null; readonly errors: readonly string[]; readonly origin: Readonly<ProjectIntentPlanComparisonOrigin> | null; }
export interface ProjectIntentPlanComparisonInput { readonly project: unknown; readonly current: unknown; readonly currentOrigin: unknown; readonly candidate: unknown; readonly candidateOrigin: unknown; }

interface ProjectSnapshot { readonly documents: readonly { readonly handleIdentity: number | null; readonly height: number | null; readonly id: string; readonly layerCount: number | null; readonly placeholderReason: string | null; readonly revisionAtAdd: number | null; readonly snapshotFidelity: string | null; readonly snapshotTileDocumentId: string | null; readonly sourceKind: 'handle' | 'snapshot' | 'placeholder'; readonly width: number | null }[]; readonly id: string; readonly updatedAt: number; }
interface OriginSnapshot { readonly kind: ProjectIntentPlanComparisonOrigin['kind']; readonly label: ProjectIntentPlanComparisonOriginLabel; readonly requestedOutcome?: string; }
interface PrivateBinding { readonly candidateCanonical: string; readonly candidateOrigin: OriginSnapshot; readonly currentCanonical: string; readonly currentOrigin: OriginSnapshot; readonly project: ProjectSnapshot; }

const INVALID = 'Project Intent plan comparison is unavailable.';
const bindings = new WeakMap<object, PrivateBinding>();
let nextComparisonId = 1;
let nextHandleIdentity = 1;
const handleIdentities = new WeakMap<object, number>();
const encoder = new TextEncoder();
const DETACH_FAILED = Symbol('detach-failed');
const PROJECT_GRAPH_MAX_NODES = 50_000;
const PROJECT_GRAPH_MAX_TEXT_BYTES = 4 * 1024 * 1024;
export const PROJECT_INTENT_PLAN_COMPARISON_SUMMARY_MAX_BYTES = 32 * 1024;

function unavailablePreparation(): ProjectIntentPlanComparisonPreparation { return { draft: null, errors: [INVALID] }; }
function unavailableValidation(): ProjectIntentPlanReplacementValidation { return { candidate: null, errors: [INVALID], origin: null }; }
function safeInteger(value: unknown): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0; }
function ownData(value: object, key: string): unknown | undefined { const descriptor = Object.getOwnPropertyDescriptor(value, key); return descriptor?.enumerable && 'value' in descriptor ? descriptor.value : undefined; }
function exactDataKeys(value: object, keys: readonly string[]): boolean { const actual = Reflect.ownKeys(value); return actual.length === keys.length && actual.every((key) => typeof key === 'string' && keys.includes(key) && Boolean((() => { const descriptor = Object.getOwnPropertyDescriptor(value, key); return descriptor?.enumerable && 'value' in descriptor; })())); }

/** Descriptor-only intake avoids invoking user getters or proxy get traps before the plan parser. */
function detachPortable(value: unknown, seen = new WeakSet<object>(), depth = 0, budget = { nodes: 0, text: 0 }): unknown | typeof DETACH_FAILED {
  try {
    if (value === null || typeof value === 'boolean' || typeof value === 'string' || typeof value === 'number') {
      if (typeof value === 'string') budget.text += encoder.encode(value).byteLength;
      return Number.isFinite(typeof value === 'number' ? value : 0) && budget.text <= 256 * 1024 ? value : DETACH_FAILED;
    }
    if (typeof value !== 'object' || depth > 32 || seen.has(value) || ++budget.nodes > 8_000 || Object.getOwnPropertySymbols(value).length > 0) return DETACH_FAILED;
    seen.add(value);
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype) return DETACH_FAILED;
      const length = Object.getOwnPropertyDescriptor(value, 'length');
      if (!length || !('value' in length) || !safeInteger(length.value) || Reflect.ownKeys(value).length !== length.value + 1) return DETACH_FAILED;
      const copied: unknown[] = [];
      for (let index = 0; index < length.value; index += 1) { const descriptor = Object.getOwnPropertyDescriptor(value, String(index)); if (!descriptor?.enumerable || !('value' in descriptor)) return DETACH_FAILED; const child = detachPortable(descriptor.value, seen, depth + 1, budget); if (child === DETACH_FAILED) return DETACH_FAILED; copied.push(child); }
      if (depth === 0) { try { structuredClone(value); } catch { return DETACH_FAILED; } }
      return copied;
    }
    if (Object.getPrototypeOf(value) !== Object.prototype) return DETACH_FAILED;
    const copied: Record<string, unknown> = {};
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== 'string') return DETACH_FAILED;
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor?.enumerable || !('value' in descriptor)) return DETACH_FAILED;
      const child = detachPortable(descriptor.value, seen, depth + 1, budget); if (child === DETACH_FAILED) return DETACH_FAILED; copied[key] = child;
    }
    // This final check rejects a transparent Proxy only after descriptor checks
    // have already rejected accessors, so neither path invokes an input getter.
    if (depth === 0) { try { structuredClone(value); } catch { return DETACH_FAILED; } }
    return copied;
  } catch { return DETACH_FAILED; }
}

/** One ordering-independent semantic encoding for all internal comparisons. */
function semantic(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(semantic).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${semantic(entry)}`).join(',')}}`;
  }
  throw new Error('Non-portable semantic value.');
}
function equal(left: unknown, right: unknown): boolean { return semantic(left) === semantic(right); }
function sameArray(left: readonly unknown[], right: readonly unknown[]): boolean { return left.length === right.length && left.every((entry, index) => equal(entry, right[index])); }
function multiset(left: readonly string[], right: readonly string[]): boolean { if (left.length !== right.length) return false; const counts = new Map<string, number>(); for (const item of left) counts.set(item, (counts.get(item) ?? 0) + 1); for (const item of right) { const count = counts.get(item); if (!count) return false; if (count === 1) counts.delete(item); else counts.set(item, count - 1); } return counts.size === 0; }

/**
 * Validates every readable Library-project field through descriptors before a
 * proxy-rejection structured clone. File handles are intentionally opaque data
 * leaves: their methods are never read or called, but cloneability is checked
 * by the final root clone.
 */
interface ProjectScanBudget { nodes: number; text: number; opaqueHandles: WeakSet<object>; }
function consumeProjectKey(key: string, budget: ProjectScanBudget): boolean { budget.text += encoder.encode(key).byteLength; return budget.text <= PROJECT_GRAPH_MAX_TEXT_BYTES; }

/** Built-in clone containers can hide unbounded or accessor-backed internals. */
function hasInternalSlot(value: object, probe: (candidate: object) => void): boolean { try { probe(value); return true; } catch { return false; } }
/** Structural Blob detection: never invoke methods or read value properties. */
function blobLikePrototype(value: object): boolean {
  try {
    let prototype: object | null = Object.getPrototypeOf(value);
    for (let depth = 0; prototype !== null && depth < 4; depth += 1, prototype = Object.getPrototypeOf(prototype)) {
      const size = Object.getOwnPropertyDescriptor(prototype, 'size');
      const type = Object.getOwnPropertyDescriptor(prototype, 'type');
      const slice = Object.getOwnPropertyDescriptor(prototype, 'slice');
      if (typeof size?.get === 'function' && typeof type?.get === 'function' && typeof slice?.value === 'function') return true;
    }
    return false;
  } catch { return true; }
}
/** Realm-agnostic method brands avoid reading user properties or trusting instanceof. */
function unsafeOpaqueContainer(value: object): boolean {
  if (ArrayBuffer.isView(value)) return true;
  if (hasInternalSlot(value, (candidate) => { ArrayBuffer.prototype.slice.call(candidate as ArrayBuffer, 0, 0); })) return true;
  if (typeof SharedArrayBuffer !== 'undefined' && hasInternalSlot(value, (candidate) => { SharedArrayBuffer.prototype.slice.call(candidate as SharedArrayBuffer, 0, 0); })) return true;
  if (hasInternalSlot(value, (candidate) => { Map.prototype.has.call(candidate as Map<unknown, unknown>, null); }) || hasInternalSlot(value, (candidate) => { Set.prototype.has.call(candidate as Set<unknown>, null); }) || hasInternalSlot(value, (candidate) => { WeakMap.prototype.has.call(candidate as WeakMap<object, unknown>, {}); }) || hasInternalSlot(value, (candidate) => { WeakSet.prototype.has.call(candidate as WeakSet<object>, {}); })) return true;
  if (hasInternalSlot(value, (candidate) => { Date.prototype.getTime.call(candidate as Date); }) || hasInternalSlot(value, (candidate) => { Object.getOwnPropertyDescriptor(RegExp.prototype, 'source')!.get!.call(candidate); })) return true;
  if (typeof URL !== 'undefined' && hasInternalSlot(value, (candidate) => { URL.prototype.toString.call(candidate as URL); })) return true;
  // Blob has no portable trap-free method brand in Node; recognize its bounded
  // prototype shape instead. A deliberately replaced prototype can evade this
  // check but remains an opaque identity leaf and is never property-read here.
  if (blobLikePrototype(value)) return true;
  if (typeof ImageData !== 'undefined' && hasInternalSlot(value, (candidate) => { Object.getOwnPropertyDescriptor(ImageData.prototype, 'data')!.get!.call(candidate); })) return true;
  return false;
}

function scanOpaqueHandle(value: unknown, seen: WeakSet<object>, depth: number, budget: ProjectScanBudget): boolean {
  try {
    if (value === null || typeof value !== 'object' || depth > 32 || ++budget.nodes > PROJECT_GRAPH_MAX_NODES) return false;
    if (unsafeOpaqueContainer(value)) return false;
    // The same handle may legitimately be referenced by more than one document.
    if (budget.opaqueHandles.has(value)) return true;
    budget.opaqueHandles.add(value);
    if (Object.getOwnPropertySymbols(value).length > 0) return false;
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== 'string' || !consumeProjectKey(key, budget)) return false;
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor?.enumerable || !('value' in descriptor)) return false;
      const child = descriptor.value;
      if (child !== null && typeof child === 'object' && (child instanceof ArrayBuffer || ArrayBuffer.isView(child))) return false;
      // Custom/native handles are leaves, but small plain own data is scanned.
      if (child !== null && typeof child === 'object' && !scanProjectGraph(child, false, seen, depth + 1, budget)) return false;
      if (typeof child === 'string' && !scanProjectGraph(child, false, seen, depth + 1, budget)) return false;
    }
    // Only now reject a transparent Proxy/uncopyable opaque leaf. Every own
    // descriptor (including nested plain data) has already been bounded and
    // checked for getters, so this cannot reach a rejected accessor.
    try { structuredClone(value); } catch { return false; }
    return true;
  } catch { return false; }
}

function scanProjectGraph(value: unknown, opaqueHandle = false, seen = new WeakSet<object>(), depth = 0, budget: ProjectScanBudget = { nodes: 0, text: 0, opaqueHandles: new WeakSet<object>() }): boolean {
  try {
    if (value === null || value === undefined || typeof value === 'boolean' || typeof value === 'number') return typeof value !== 'number' || Number.isFinite(value);
    if (typeof value === 'string') { budget.text += encoder.encode(value).byteLength; return budget.text <= PROJECT_GRAPH_MAX_TEXT_BYTES; }
    if (opaqueHandle) return scanOpaqueHandle(value, seen, depth, budget);
    if (typeof value !== 'object' || depth > 32 || seen.has(value) || ++budget.nodes > PROJECT_GRAPH_MAX_NODES) return false;
    seen.add(value);
    if (Object.getOwnPropertySymbols(value).length > 0) return false;
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype) return false;
      const length = Object.getOwnPropertyDescriptor(value, 'length');
      if (!length || !('value' in length) || !safeInteger(length.value) || Reflect.ownKeys(value).length !== length.value + 1) return false;
      for (let index = 0; index < length.value; index += 1) { const key = String(index); const descriptor = Object.getOwnPropertyDescriptor(value, key); if (!consumeProjectKey(key, budget) || !descriptor?.enumerable || !('value' in descriptor) || !scanProjectGraph(descriptor.value, false, seen, depth + 1, budget)) return false; }
      return true;
    }
    if (Object.getPrototypeOf(value) !== Object.prototype) return false;
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== 'string' || !consumeProjectKey(key, budget)) return false;
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor?.enumerable || !('value' in descriptor)) return false;
      const kind = ownData(value, 'kind');
      if (!scanProjectGraph(descriptor.value, key === 'handle' && kind === 'handle', seen, depth + 1, budget)) return false;
    }
    return true;
  } catch { return false; }
}

function validSourceShape(value: object): 'handle' | 'snapshot' | 'placeholder' | null {
  try {
    const kind = ownData(value, 'kind');
    const keys = Reflect.ownKeys(value);
    const exact = (allowed: readonly string[], required: readonly string[]) => keys.length >= required.length && keys.length <= allowed.length && required.every((key) => keys.includes(key)) && keys.every((key) => typeof key === 'string' && allowed.includes(key) && Boolean((() => { const descriptor = Object.getOwnPropertyDescriptor(value, key); return descriptor?.enumerable && 'value' in descriptor; })()));
    if (kind === 'handle') return exact(['kind', 'handle'], ['kind', 'handle']) ? kind : null;
    if (kind === 'snapshot') return exact(['kind', 'tileDocumentId', 'fidelity'], ['kind', 'tileDocumentId']) && typeof ownData(value, 'tileDocumentId') === 'string' ? kind : null;
    return kind === 'placeholder' && exact(['kind', 'reason'], ['kind', 'reason']) ? kind : null;
  } catch { return null; }
}

function handleIdentity(value: unknown): number | null {
  if (value === null || typeof value !== 'object') return null;
  let identity = handleIdentities.get(value);
  if (identity === undefined) { identity = nextHandleIdentity++; handleIdentities.set(value, identity); }
  return identity;
}

function projectSnapshot(value: unknown): ProjectSnapshot | null {
  try {
    if (!scanProjectGraph(value)) return null;
    if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length > 0) return null;
    const id = ownData(value, 'id'); const updatedAt = ownData(value, 'updatedAt'); const documents = ownData(value, 'documents');
    if (typeof id !== 'string' || !safeInteger(updatedAt) || !Array.isArray(documents) || Object.getPrototypeOf(documents) !== Array.prototype || Object.getOwnPropertySymbols(documents).length > 0) return null;
    const length = Object.getOwnPropertyDescriptor(documents, 'length'); if (!length || !('value' in length) || !safeInteger(length.value) || Reflect.ownKeys(documents).length !== length.value + 1) return null;
    const copied: ProjectSnapshot['documents'][number][] = []; const ids = new Set<string>();
    for (let index = 0; index < length.value; index += 1) {
      const entry = Object.getOwnPropertyDescriptor(documents, String(index)); if (!entry?.enumerable || !('value' in entry) || entry.value === null || typeof entry.value !== 'object' || Array.isArray(entry.value) || Object.getPrototypeOf(entry.value) !== Object.prototype || Object.getOwnPropertySymbols(entry.value).length > 0) return null;
      const documentId = ownData(entry.value, 'id'); const revisionAtAdd = ownData(entry.value, 'revisionAtAdd'); const width = ownData(entry.value, 'width'); const height = ownData(entry.value, 'height'); const layerCount = ownData(entry.value, 'layerCount'); const source = ownData(entry.value, 'source');
      if (typeof documentId !== 'string' || ids.has(documentId) || (revisionAtAdd !== undefined && !safeInteger(revisionAtAdd)) || (width !== undefined && !safeInteger(width)) || (height !== undefined && !safeInteger(height)) || (layerCount !== undefined && !safeInteger(layerCount)) || source === null || typeof source !== 'object' || Array.isArray(source) || Object.getPrototypeOf(source) !== Object.prototype || Object.getOwnPropertySymbols(source).length > 0) return null;
      const sourceKind = validSourceShape(source); if (!sourceKind) return null;
      const tileDocumentId = ownData(source, 'tileDocumentId'); const fidelity = ownData(source, 'fidelity'); const reason = ownData(source, 'reason'); const handle = ownData(source, 'handle');
      if ((sourceKind === 'snapshot' && (typeof tileDocumentId !== 'string' || (fidelity !== undefined && fidelity !== 'editable' && fidelity !== 'flattened')))
        || (sourceKind === 'placeholder' && (reason !== 'remote-handle' && reason !== 'remote-pending'))
        || (sourceKind === 'handle' && handleIdentity(handle) === null)) return null;
      ids.add(documentId); copied.push(Object.freeze({ handleIdentity: sourceKind === 'handle' ? handleIdentity(handle) : null, height: (height as number | undefined) ?? null, id: documentId, layerCount: (layerCount as number | undefined) ?? null, placeholderReason: sourceKind === 'placeholder' ? reason as string : null, revisionAtAdd: (revisionAtAdd as number | undefined) ?? null, snapshotFidelity: sourceKind === 'snapshot' ? (fidelity as string | undefined) ?? null : null, snapshotTileDocumentId: sourceKind === 'snapshot' ? tileDocumentId as string : null, sourceKind, width: (width as number | undefined) ?? null }));
    }
    // A Proxy is rejected atomically here, after data-descriptor checks have
    // ruled out accessors, so this never invokes project getters or handles.
    try { structuredClone(value); } catch { return null; }
    return Object.freeze({ documents: Object.freeze(copied), id, updatedAt });
  } catch { return null; }
}
function originSnapshot(value: unknown): OriginSnapshot | null {
  try {
    if (!scanProjectGraph(value)) return null;
    if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length > 0) return null;
    const kind = ownData(value, 'kind');
    const requestedOutcome = ownData(value, 'requestedOutcome');
    if (kind === 'generated-locally' && exactDataKeys(value, ['kind', 'requestedOutcome']) && typeof requestedOutcome === 'string') { try { structuredClone(value); } catch { return null; } return Object.freeze({ kind, label: 'Local Companion Proposal', requestedOutcome }); }
    if (kind === 'imported-plan' && exactDataKeys(value, ['kind'])) { try { structuredClone(value); } catch { return null; } return Object.freeze({ kind, label: 'Imported Plan' }); }
    return null;
  } catch { return null; }
}
function sameProject(left: ProjectSnapshot, right: ProjectSnapshot): boolean { return equal(left, right); }
function sameOrigin(left: OriginSnapshot, right: OriginSnapshot): boolean { return left.kind === right.kind && left.requestedOutcome === right.requestedOutcome; }
function detachedOrigin(origin: OriginSnapshot): Readonly<ProjectIntentPlanComparisonOrigin> { return origin.kind === 'generated-locally' ? Object.freeze({ kind: origin.kind, requestedOutcome: origin.requestedOutcome! }) : Object.freeze({ kind: origin.kind }); }
function parsedPlan(value: unknown): ProjectIntentPlanV1 | null { const detached = detachPortable(value); if (detached === DETACH_FAILED) return null; try { return parseProjectIntentPlanV1(detached).plan; } catch { return null; } }
function planMatchesProject(project: ProjectSnapshot, plan: ProjectIntentPlanV1): boolean {
  if (plan.project.id !== project.id || plan.project.version !== project.updatedAt) return false;
  const docs = new Map(project.documents.map((document) => [document.id, document])); const ids = new Set<string>();
  for (const target of plan.targets) { if (ids.has(target.id)) return false; ids.add(target.id); const document = docs.get(target.id); if (!document || document.sourceKind === 'placeholder' || (document.revisionAtAdd ?? null) !== target.version) return false; }
  let cursor = 0; for (const document of project.documents) if (document.sourceKind !== 'placeholder' && plan.targets[cursor]?.id === document.id) cursor += 1;
  return cursor === plan.targets.length && ids.has(plan.representativeTargetId);
}

function actionSignature(action: ProjectIntentPlanV1['oneOffActions'][number]): unknown { return { arguments: action.arguments, classification: action.classification, toolName: action.toolName }; }
function lane(current: readonly unknown[], candidate: readonly unknown[]): Lane { const currentKeys = current.map(semantic); const candidateKeys = candidate.map(semantic); const currentCounts = new Map<string, number>(); const candidateCounts = new Map<string, number>(); for (const key of currentKeys) currentCounts.set(key, (currentCounts.get(key) ?? 0) + 1); for (const key of candidateKeys) candidateCounts.set(key, (candidateCounts.get(key) ?? 0) + 1); let addedCount = 0; let removedCount = 0; for (const [key, count] of candidateCounts) addedCount += Math.max(0, count - (currentCounts.get(key) ?? 0)); for (const [key, count] of currentCounts) removedCount += Math.max(0, count - (candidateCounts.get(key) ?? 0)); return Object.freeze({ addedCount, candidateCount: candidate.length, changed: !sameArray(current, candidate), currentCount: current.length, orderChanged: multiset(currentKeys, candidateKeys) && !sameArray(current, candidate), removedCount }); }
function actions(plan: ProjectIntentPlanV1, planningOnly: boolean): unknown[] { return plan.oneOffActions.filter((action) => (action.classification.replay === 'never') === planningOnly).map(actionSignature); }
function gapSignatures(plan: ProjectIntentPlanV1): unknown[] { return plan.capabilityGaps.map((gap) => ({ capability: gap.capability })); }

function safeStepLabel(step: { type: string; action?: unknown }): string {
  if (step.type === 'apply-photo-action') { const actions: Record<string, string> = { denoise: 'Denoise', dehaze: 'Dehaze', 'auto-levels': 'Auto Levels', 'auto-white-balance': 'Auto White Balance', 'auto-color-enhance': 'Auto Color Enhance' }; return typeof step.action === 'string' && actions[step.action] ? `Apply Photo Action: ${actions[step.action]}` : 'Apply Reviewed Photo Action'; }
  const labels: Record<string, string> = { 'apply-look-preset': 'Apply Reviewed Look Preset', 'apply-layer-style-preset': 'Apply Reviewed Layer Style Preset', 'apply-text-style-preset': 'Apply Reviewed Text Style Preset', 'add-text-layer': 'Add Reviewed Text Layer', 'set-foreground-color': 'Set Foreground Color', 'set-background-color': 'Set Background Color', 'resize-canvas': 'Resize Canvas', 'fit-to-window': 'Fit Document to Viewport', export: 'Export Reviewed Output', 'operator-note': 'Operator Note' };
  return labels[step.type] ?? 'Reviewed Step';
}
function lcsPairs(current: readonly string[], candidate: readonly string[]): Array<[number, number]> { const table = Array.from({ length: current.length + 1 }, () => new Uint16Array(candidate.length + 1)); for (let i = current.length - 1; i >= 0; i -= 1) for (let j = candidate.length - 1; j >= 0; j -= 1) table[i]![j] = current[i] === candidate[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!); const pairs: Array<[number, number]> = []; let i = 0; let j = 0; while (i < current.length && j < candidate.length) { if (current[i] === candidate[j]) { pairs.push([i, j]); i += 1; j += 1; } else if (table[i + 1]![j]! >= table[i]![j + 1]!) i += 1; else j += 1; } return pairs; }
function replayable(current: ProjectIntentPlanV1, candidate: ProjectIntentPlanV1) {
  const currentBatch = current.replayableBatch; const candidateBatch = candidate.replayableBatch;
  if (!currentBatch || !candidateBatch) return { candidateStepCount: candidateBatch?.recipe.steps.length ?? 0, currentStepCount: currentBatch?.recipe.steps.length ?? 0, metadataChanged: Boolean(currentBatch || candidateBatch), presence: currentBatch ? 'removed' as const : candidateBatch ? 'added' as const : 'unchanged' as const, snapshotsChanged: Boolean(currentBatch || candidateBatch), stepChanges: Object.freeze([] as StepChange[]) };
  const currentSteps = currentBatch.recipe.steps; const candidateSteps = candidateBatch.recipe.steps; const currentKeys = currentSteps.map(semantic); const candidateKeys = candidateSteps.map(semantic); const pairs = lcsPairs(currentKeys, candidateKeys); const pairedCurrent = new Set(pairs.map(([index]) => index)); const pairedCandidate = new Set(pairs.map(([, index]) => index)); const changes: StepChange[] = [];
  // Pair remaining identical steps deterministically as reorders, including duplicate values.
  for (let ci = 0; ci < currentSteps.length; ci += 1) if (!pairedCurrent.has(ci)) for (let ni = 0; ni < candidateSteps.length; ni += 1) if (!pairedCandidate.has(ni) && currentKeys[ci] === candidateKeys[ni]) { pairedCurrent.add(ci); pairedCandidate.add(ni); changes.push(Object.freeze({ change: 'reordered', label: safeStepLabel(candidateSteps[ni]!) })); break; }
  // Then pair stable-position/same-family edits; never also classify them as additions/removals.
  for (let index = 0; index < Math.min(currentSteps.length, candidateSteps.length); index += 1) if (!pairedCurrent.has(index) && !pairedCandidate.has(index) && currentSteps[index]!.type === candidateSteps[index]!.type) { pairedCurrent.add(index); pairedCandidate.add(index); changes.push(Object.freeze({ change: 'same-position-details-changed', label: safeStepLabel(candidateSteps[index]!) })); }
  for (let index = 0; index < currentSteps.length; index += 1) if (!pairedCurrent.has(index)) changes.push(Object.freeze({ change: 'removed', label: safeStepLabel(currentSteps[index]!) }));
  for (let index = 0; index < candidateSteps.length; index += 1) if (!pairedCandidate.has(index)) changes.push(Object.freeze({ change: 'added', label: safeStepLabel(candidateSteps[index]!) }));
  const currentMetadata = { classification: currentBatch.classification, recipe: { description: currentBatch.recipe.description, id: currentBatch.recipe.id, loop: currentBatch.recipe.loop, name: currentBatch.recipe.name, tags: currentBatch.recipe.tags } }; const candidateMetadata = { classification: candidateBatch.classification, recipe: { description: candidateBatch.recipe.description, id: candidateBatch.recipe.id, loop: candidateBatch.recipe.loop, name: candidateBatch.recipe.name, tags: candidateBatch.recipe.tags } };
  return { candidateStepCount: candidateSteps.length, currentStepCount: currentSteps.length, metadataChanged: !equal(currentMetadata, candidateMetadata), presence: equal(currentBatch, candidateBatch) ? 'unchanged' as const : 'changed' as const, snapshotsChanged: !equal(currentBatch.lookPresetSnapshots, candidateBatch.lookPresetSnapshots), stepChanges: Object.freeze(changes) };
}
function frozenDraft(draft: ProjectIntentPlanComparisonDraft): ProjectIntentPlanComparisonDraft { Object.freeze(draft.metadata); Object.freeze(draft.oneTime); Object.freeze(draft.planningOnly); Object.freeze(draft.capabilityGaps); Object.freeze(draft.targets); Object.freeze(draft.replayable.stepChanges); Object.freeze(draft.replayable); return Object.freeze(draft); }

function validatedBoundDraft(draftCandidate: unknown, input: ProjectIntentPlanComparisonInput): { binding: PrivateBinding; candidate: ProjectIntentPlanV1; current: ProjectIntentPlanV1 } | null {
  try {
    if (draftCandidate === null || typeof draftCandidate !== 'object') return null;
    const binding = bindings.get(draftCandidate); const project = projectSnapshot(input.project); const current = parsedPlan(input.current); const candidate = parsedPlan(input.candidate); const currentOrigin = originSnapshot(input.currentOrigin); const candidateOrigin = originSnapshot(input.candidateOrigin);
    if (!binding || !project || !current || !candidate || !currentOrigin || !candidateOrigin || !planMatchesProject(project, current) || !planMatchesProject(project, candidate)) return null;
    const currentCanonical = semantic(current); const candidateCanonical = semantic(candidate);
    if (binding.currentCanonical !== currentCanonical || binding.candidateCanonical !== candidateCanonical || !sameProject(binding.project, project) || !sameOrigin(binding.currentOrigin, currentOrigin) || !sameOrigin(binding.candidateOrigin, candidateOrigin)) return null;
    return { binding, candidate, current };
  } catch { return null; }
}

export function prepareProjectIntentPlanComparisonDraft(input: ProjectIntentPlanComparisonInput): ProjectIntentPlanComparisonPreparation {
  try {
    const project = projectSnapshot(input.project); const current = parsedPlan(input.current); const candidate = parsedPlan(input.candidate); const currentOrigin = originSnapshot(input.currentOrigin); const candidateOrigin = originSnapshot(input.candidateOrigin);
    if (!project || !current || !candidate || !currentOrigin || !candidateOrigin || !planMatchesProject(project, current) || !planMatchesProject(project, candidate)) return unavailablePreparation();
    const currentCanonical = semantic(current); const candidateCanonical = semantic(candidate); const currentTargets = new Map(current.targets.map((target) => [target.id, target])); const candidateTargets = new Map(candidate.targets.map((target) => [target.id, target])); const replay = replayable(current, candidate);
    const draft = frozenDraft({ candidateOrigin: candidateOrigin.label, comparisonId: nextComparisonId++, currentOrigin: currentOrigin.label, metadata: { changed: current.representativeTargetId !== candidate.representativeTargetId || replay.metadataChanged }, oneTime: lane(actions(current, false), actions(candidate, false)), overall: currentCanonical === candidateCanonical ? 'identical' : 'changed', planningOnly: lane(actions(current, true), actions(candidate, true)), reviewReferencesChanged: !sameArray(current.oneOffActions.map((action) => action.id), candidate.oneOffActions.map((action) => action.id)) || !sameArray(current.capabilityGaps.map((gap) => gap.id), candidate.capabilityGaps.map((gap) => gap.id)), replayable: { candidateStepCount: replay.candidateStepCount, currentStepCount: replay.currentStepCount, presence: replay.presence, snapshotsChanged: replay.snapshotsChanged, stepChanges: replay.stepChanges }, capabilityGaps: lane(gapSignatures(current), gapSignatures(candidate)), targets: { addedCount: candidate.targets.filter((target) => !currentTargets.has(target.id)).length, candidateCount: candidate.targets.length, changedCount: candidate.targets.filter((target) => currentTargets.has(target.id) && currentTargets.get(target.id)!.version !== target.version).length, currentCount: current.targets.length, orderChanged: multiset(current.targets.map((target) => target.id), candidate.targets.map((target) => target.id)) && !sameArray(current.targets.map((target) => target.id), candidate.targets.map((target) => target.id)), removedCount: current.targets.filter((target) => !candidateTargets.has(target.id)).length, representativeChanged: current.representativeTargetId !== candidate.representativeTargetId } });
    bindings.set(draft, Object.freeze({ candidateCanonical, candidateOrigin, currentCanonical, currentOrigin, project })); return { draft, errors: [] };
  } catch { return unavailablePreparation(); }
}
export function validateProjectIntentPlanReplacementDraft(draftCandidate: unknown, input: ProjectIntentPlanComparisonInput): ProjectIntentPlanReplacementValidation {
  const validated = validatedBoundDraft(draftCandidate, input);
  if (!validated || validated.binding.currentCanonical === validated.binding.candidateCanonical) return unavailableValidation();
  return { candidate: validated.candidate, errors: [], origin: detachedOrigin(validated.binding.candidateOrigin) };
}

/** Exports only a current, opaque comparison projection; it has no execution authority. */
export function serializeProjectIntentPlanComparisonSummary(draftCandidate: unknown, input: ProjectIntentPlanComparisonInput): string | null {
  const validated = validatedBoundDraft(draftCandidate, input);
  if (!validated) return null;
  const draft = draftCandidate as ProjectIntentPlanComparisonDraft;
  const lane = (label: string, value: Lane): readonly string[] => [
    `- ${label}: current ${value.currentCount}; candidate ${value.candidateCount}; added ${value.addedCount}; removed ${value.removedCount}; order changed ${value.orderChanged ? 'yes' : 'no'}; changed ${value.changed ? 'yes' : 'no'}.`,
  ];
  const lines = [
    '# GIMPshop Web Plan Comparison',
    '',
    `Current source: ${draft.currentOrigin}.`,
    `Candidate source: ${draft.candidateOrigin}.`,
    `Overall: ${draft.overall}.`,
    '',
    '## Targets',
    '',
    `- Current ${draft.targets.currentCount}; candidate ${draft.targets.candidateCount}; added ${draft.targets.addedCount}; removed ${draft.targets.removedCount}; changed ${draft.targets.changedCount}; order changed ${draft.targets.orderChanged ? 'yes' : 'no'}; representative changed ${draft.targets.representativeChanged ? 'yes' : 'no'}.`,
    '',
    '## Replayable Batch',
    '',
    `- Presence: ${draft.replayable.presence}. Current steps: ${draft.replayable.currentStepCount}. Candidate steps: ${draft.replayable.candidateStepCount}. Snapshots changed: ${draft.replayable.snapshotsChanged ? 'yes' : 'no'}.`,
    ...(draft.replayable.stepChanges.length ? draft.replayable.stepChanges.map((change, index) => `${index + 1}. ${change.change}: ${change.label}.`) : ['- No safe step changes detected.']),
    '',
    '## Other Comparison Signals',
    '',
    `- Metadata changed: ${draft.metadata.changed ? 'yes' : 'no'}.`,
    `- Private review references changed: ${draft.reviewReferencesChanged ? 'yes' : 'no'}.`,
    ...lane('One-time proposals', draft.oneTime),
    ...lane('Planning-only proposals', draft.planningOnly),
    ...lane('Capability gaps', draft.capabilityGaps),
    '',
    'Local descriptive comparison only. No approval, provider, canary, Jobs, or execution authority is conveyed.',
    '',
  ];
  const text = lines.join('\n');
  return encoder.encode(text).byteLength <= PROJECT_INTENT_PLAN_COMPARISON_SUMMARY_MAX_BYTES ? text : null;
}
