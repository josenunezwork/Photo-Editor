import { parseAiTreatmentPlanArtifact, type AiTreatmentPlanArtifact } from '@/lib/automation/project/aiTreatmentPlan';
import { AUTOMATION_PHOTO_ACTIONS, type AutomationRecipeStep } from '@/lib/automation/recipe/recipeTypes';

/** Local comparison only: these handles never approve, queue, or execute a treatment. */
export type AiTreatmentPlanComparisonChange = 'unchanged' | 'reordered' | 'replaced' | 'added' | 'removed';
export type AiTreatmentPlanComparisonOrigin = 'Imported Plan' | 'Local Companion';
export type AiTreatmentPlanComparisonPrompt = 'Goal' | 'Example';
export type AiTreatmentPlanComparisonEffort = 'Fast' | 'Detailed';
export interface AiTreatmentPlanComparisonContext {
  readonly project: unknown;
  readonly origin:
    | { readonly plan: 'imported'; readonly prompt: 'unknown'; readonly effort: 'unknown' }
    | { readonly plan: 'local-companion'; readonly prompt: 'goal' | 'example'; readonly effort: 'fast' | 'detailed' };
  /** Never rendered; imported callers may omit this and receive an unknown comparison. */
  readonly representativeTargetId?: unknown;
}
export interface AiTreatmentPlanComparisonSession { readonly kind: 'ai-treatment-plan-comparison-session'; }
export interface AiTreatmentPlanComparisonSnapshot { readonly kind: 'ai-treatment-plan-comparison-snapshot'; }
export interface AiTreatmentPlanComparisonResult {
  readonly kind: 'ai-treatment-plan-comparison-result';
  readonly changes: ReadonlyArray<Readonly<{ readonly change: AiTreatmentPlanComparisonChange; readonly label: string; readonly ordinal: number }>>;
  readonly origin: Readonly<{ readonly effortChanged: boolean | 'unknown'; readonly planChanged: boolean; readonly promptChanged: boolean | 'unknown' }>;
  readonly overall: 'unchanged' | 'changed';
  readonly sources: Readonly<{ readonly currentHandles: number; readonly currentSnapshots: number; readonly previousHandles: number; readonly previousSnapshots: number }>;
  readonly targets: Readonly<{ readonly added: number; readonly removed: number; readonly retained: number; readonly representativeChanged: boolean | 'unknown' }>;
}

interface ProjectWitness { id: string; updatedAt: number; documents: readonly { id: string; revision: number | undefined; source: 'handle' | 'snapshot' | 'placeholder'; width: number; height: number }[]; }
interface Origin { plan: AiTreatmentPlanComparisonOrigin; prompt: AiTreatmentPlanComparisonPrompt | null; effort: AiTreatmentPlanComparisonEffort | null; }
interface PrivateSnapshot { artifact: AiTreatmentPlanArtifact; witness: ProjectWitness; origin: Origin; representativeTargetId: string | null; token: string; domain: object; }
const sessions = new WeakMap<object, { salt: string; domain: object }>();
const snapshots = new WeakMap<object, PrivateSnapshot>();
const comparisons = new WeakSet<object>();
let nonce = 0;
const FAIL = 'AI treatment plan comparison is unavailable.';

function frozen<T>(value: T): T { return Object.freeze(value); }
function deepFreeze<T>(value: T): T { if (value && typeof value === 'object' && !Object.isFrozen(value)) { for (const key of Reflect.ownKeys(value)) deepFreeze((value as Record<PropertyKey, unknown>)[key]); Object.freeze(value); } return value; }
function data(value: object, key: string): unknown { const d = Object.getOwnPropertyDescriptor(value, key); return d && d.enumerable && 'value' in d ? d.value : undefined; }
function plain(value: unknown): value is object { return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype && Object.getOwnPropertySymbols(value).length === 0; }
function safeInt(value: unknown): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0; }
function exactData(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  try {
    if (!plain(value)) return null;
    const own = Reflect.ownKeys(value); if (own.length !== keys.length || own.some((key) => typeof key !== 'string' || !keys.includes(key))) return null;
    const out: Record<string, unknown> = {};
    for (const key of keys) { const descriptor = Object.getOwnPropertyDescriptor(value, key); if (!descriptor || !descriptor.enumerable || !descriptor.configurable || !descriptor.writable || !('value' in descriptor)) return null; out[key] = descriptor.value; }
    return out;
  } catch { return null; }
}
function contextFields(value: unknown): { project: unknown; origin: unknown; representative: unknown; hasRepresentative: boolean } | null {
  try {
    if (!plain(value)) return null;
    const keys = Reflect.ownKeys(value); if (keys.some((key) => typeof key !== 'string' || (key !== 'project' && key !== 'origin' && key !== 'representativeTargetId')) || keys.length < 2 || keys.length > 3) return null;
    const fields: Record<string, unknown> = {};
    for (const key of ['project', 'origin', 'representativeTargetId']) { const descriptor = Object.getOwnPropertyDescriptor(value, key); if (!descriptor) { if (key === 'representativeTargetId') continue; return null; } if (!descriptor.enumerable || !descriptor.configurable || !descriptor.writable || !('value' in descriptor)) return null; fields[key] = descriptor.value; }
    return { project: fields.project, origin: fields.origin, representative: fields.representativeTargetId, hasRepresentative: Object.prototype.hasOwnProperty.call(fields, 'representativeTargetId') };
  } catch { return null; }
}

/** Descriptor-only JSON clone: blocks getters, proxies that throw, cycles, sparse arrays, and custom prototypes. */
function detach(value: unknown): unknown | null {
  const seen = new WeakSet<object>(); let count = 0; let bytes = 0; const encoder = new TextEncoder(); const limit = 1024 * 1024;
  const add = (amount: number): boolean => { bytes += amount; return bytes <= limit; };
  const quoted = (text: string): boolean => { if (text.length > limit - bytes) return false; const json = JSON.stringify(text); if (json.length > limit - bytes) return false; return add(encoder.encode(json).byteLength); };
  const copy = (entry: unknown, depth: number): unknown | null => {
    if (depth > 32 || ++count > 50_000) return null;
    if (entry === null) return add(4) ? entry : null;
    if (typeof entry === 'boolean') return add(entry ? 4 : 5) ? entry : null;
    if (typeof entry === 'string') return quoted(entry) ? entry : null;
    if (typeof entry === 'number') { const rendered = Number.isFinite(entry) ? String(entry) : ''; return rendered && add(rendered.length) ? entry : null; }
    if (typeof entry !== 'object') return null;
    try {
      if (seen.has(entry) || Object.getOwnPropertySymbols(entry).length) return null;
      seen.add(entry);
      if (Array.isArray(entry)) {
        if (Object.getPrototypeOf(entry) !== Array.prototype) return null;
        const length = Object.getOwnPropertyDescriptor(entry, 'length');
        if (!length || !('value' in length) || !safeInt(length.value) || Reflect.ownKeys(entry).length !== length.value + 1) return null;
        if (!add(1)) return null; const out: unknown[] = [];
        for (let i = 0; i < length.value; i += 1) { if (i && !add(1)) return null; const d = Object.getOwnPropertyDescriptor(entry, String(i)); if (!d || !('value' in d) || !d.enumerable || !d.configurable || !d.writable) return null; const next = copy(d.value, depth + 1); if (next === null && d.value !== null) return null; out.push(next); } if (!add(1)) return null;
        seen.delete(entry); return out;
      }
      if (Object.getPrototypeOf(entry) !== Object.prototype) return null;
      if (!add(1)) return null; const out: Record<string, unknown> = {}; let index = 0;
      for (const key of Reflect.ownKeys(entry)) { if (typeof key !== 'string' || key.length > limit - bytes || key === '__proto__' || key === 'constructor' || key === 'prototype') return null; if (index++ && !add(1)) return null; if (!quoted(key) || !add(1)) return null; const d = Object.getOwnPropertyDescriptor(entry, key); if (!d || !('value' in d) || !d.enumerable || !d.configurable || !d.writable) return null; const next = copy(d.value, depth + 1); if (next === null && d.value !== null) return null; out[key] = next; } if (!add(1)) return null;
      seen.delete(entry); return out;
    } catch { return null; }
  };
  return copy(value, 0);
}

function witness(value: unknown): ProjectWitness | null {
  try {
    if (!plain(value)) return null;
    const id = data(value, 'id'), updatedAt = data(value, 'updatedAt');
    if (typeof id !== 'string' || !safeInt(updatedAt)) return null;
    const docs = data(value, 'documents'); if (!Array.isArray(docs) || Object.getPrototypeOf(docs) !== Array.prototype || Object.getOwnPropertySymbols(docs).length) return null;
    const len = Object.getOwnPropertyDescriptor(docs, 'length'); if (!len || !('value' in len) || !safeInt(len.value) || Reflect.ownKeys(docs).length !== len.value + 1 || len.enumerable || len.configurable || !len.writable) return null;
    const ids = new Set<string>(); const result: ProjectWitness['documents'][number][] = [];
    for (let i = 0; i < len.value; i += 1) { const d = Object.getOwnPropertyDescriptor(docs, String(i)); if (!d || !('value' in d) || !d.enumerable || !d.configurable || !d.writable || !plain(d.value)) return null; const document = d.value; const documentId = data(document, 'id'), revision = data(document, 'revisionAtAdd'), source = data(document, 'source'), width = data(document, 'width'), height = data(document, 'height'); if (typeof documentId !== 'string' || ids.has(documentId) || (revision !== undefined && !safeInt(revision)) || !safeInt(width) || !safeInt(height) || width < 1 || height < 1 || !plain(source)) return null; const kind = data(source, 'kind'); if (kind !== 'handle' && kind !== 'snapshot' && kind !== 'placeholder') return null; ids.add(documentId); result.push({ id: documentId, revision: revision as number | undefined, source: kind, width, height }); }
    return frozen({ id: id as string, updatedAt: updatedAt as number, documents: frozen(result.map(frozen)) });
  } catch { return null; }
}
function origin(value: unknown): Origin | null { const o = exactData(value, ['plan', 'prompt', 'effort']); if (!o) return null; if (o.plan === 'imported' && o.prompt === 'unknown' && o.effort === 'unknown') return frozen({ plan: 'Imported Plan', prompt: null, effort: null }); if (o.plan !== 'local-companion' || (o.prompt !== 'goal' && o.prompt !== 'example') || (o.effort !== 'fast' && o.effort !== 'detailed')) return null; return frozen({ plan: 'Local Companion', prompt: o.prompt === 'goal' ? 'Goal' : 'Example', effort: o.effort === 'fast' ? 'Fast' : 'Detailed' }); }
function matches(artifact: AiTreatmentPlanArtifact, project: ProjectWitness): boolean {
  if (artifact.projectId !== project.id || artifact.projectUpdatedAt !== project.updatedAt || artifact.selectedProjectRefIds.length === 0 || artifact.selectedProjectRefIds.length > 1000 || new Set(artifact.selectedProjectRefIds).size !== artifact.selectedProjectRefIds.length) return false;
  const eligible = project.documents.filter((d) => d.source !== 'placeholder'); let cursor = 0;
  for (const document of eligible) if (artifact.selectedProjectRefIds[cursor] === document.id) cursor += 1;
  if (cursor !== artifact.selectedProjectRefIds.length || artifact.selectedProjectRefIds.some((id) => !eligible.some((document) => document.id === id))) return false;
  const selected = project.documents.filter((document) => artifact.selectedProjectRefIds.includes(document.id));
  const texts = artifact.recipeSnapshot.steps.filter((step) => step.type === 'add-text-layer'); const resize = artifact.recipeSnapshot.steps[0]?.type === 'resize-canvas' ? artifact.recipeSnapshot.steps[0] : null;
  if (artifact.version === 2 && texts.length && !resize) { if (!selected.every((document) => document.source === 'snapshot')) return false; if (new Set(selected.map((document) => `${document.width}x${document.height}`)).size !== 1) return false; const first = selected[0]!; if (texts.some((step) => step.text.position && (step.text.position.x < 0 || step.text.position.y < 0 || step.text.position.x >= first.width || step.text.position.y >= first.height))) return false; }
  return true;
}
function safeLabel(step: AutomationRecipeStep): string { if (step.type === 'resize-canvas') return 'Resize Canvas'; if (step.type === 'apply-photo-action') return `Apply ${AUTOMATION_PHOTO_ACTIONS.find((x) => x.id === step.action)?.label ?? 'Photo Action'}`; if (step.type === 'apply-look-preset') return step.presetId === 'vivid' ? 'Apply Frozen Vivid' : step.presetId === 'matte-fade' ? 'Apply Frozen Matte Fade' : step.presetId === 'sepia' ? 'Apply Frozen Sepia Look' : 'Apply Frozen Look'; if (step.type === 'add-text-layer') return 'Add Fixed Text'; return 'Export Fixed Flattened PNG'; }
function semantic(value: unknown): string { if (Array.isArray(value)) return `[${value.map(semantic).join(',')}]`; if (value !== null && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${semantic((value as Record<string, unknown>)[key])}`).join(',')}}`; return JSON.stringify(value); }
function stable(step: AutomationRecipeStep): string { return step.type === 'apply-photo-action' ? `photo:${step.action}` : step.type === 'apply-look-preset' ? `look:${step.presetId}` : step.type; }
function lcs(a: readonly string[], b: readonly string[]): Set<string> { const table = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1)); for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) table[i]![j] = a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!); const out = new Set<string>(); let i = 0, j = 0; while (i < a.length && j < b.length) { if (a[i] === b[j]) { out.add(`${i}:${j}`); i++; j++; } else if (table[i + 1]![j]! >= table[i]![j + 1]!) i++; else j++; } return out; }

export function createAiTreatmentPlanComparisonSession(): AiTreatmentPlanComparisonSession { const handle = frozen({ kind: 'ai-treatment-plan-comparison-session' as const }); sessions.set(handle, frozen({ salt: `local-${++nonce}-${Math.random().toString(36).slice(2)}`, domain: Object.freeze({}) })); return handle; }
/** A UI guard only; it does not confer execution or approval authority. */
export function isAiTreatmentPlanComparisonResult(value: unknown): value is AiTreatmentPlanComparisonResult { return value !== null && typeof value === 'object' && comparisons.has(value); }
export function prepareAiTreatmentPlanComparisonSnapshot(session: unknown, artifactInput: unknown, context: unknown): { readonly snapshot: AiTreatmentPlanComparisonSnapshot | null; readonly errors: readonly string[] } {
  try { const s = session !== null && typeof session === 'object' ? sessions.get(session) : undefined; const cloned = detach(artifactInput); const fields = contextFields(context); const project = fields ? witness(fields.project) : null, o = fields ? origin(fields.origin) : null; const representative = fields?.representative; if (!s || cloned === null || !project || !o || (fields?.hasRepresentative && typeof representative !== 'string')) throw new Error(); const serialized = JSON.stringify(cloned); if (new TextEncoder().encode(serialized).byteLength > 1024 * 1024) throw new Error(); const parsed = parseAiTreatmentPlanArtifact(serialized).artifact; if (!parsed || !matches(parsed, project) || (typeof representative === 'string' && !parsed.selectedProjectRefIds.includes(representative))) throw new Error(); const token = `${s.salt}:${++nonce}`; const handle = frozen({ kind: 'ai-treatment-plan-comparison-snapshot' as const }); snapshots.set(handle, frozen({ artifact: parsed, witness: project, origin: o, representativeTargetId: typeof representative === 'string' ? representative : null, token, domain: s.domain })); return frozen({ snapshot: handle, errors: frozen([]) }); } catch { return frozen({ snapshot: null, errors: frozen([FAIL]) }); }
}
export function compareAiTreatmentPlanSnapshots(previousHandle: unknown, currentHandle: unknown): { readonly comparison: AiTreatmentPlanComparisonResult | null; readonly errors: readonly string[] } {
  try { const previous = previousHandle !== null && typeof previousHandle === 'object' ? snapshots.get(previousHandle) : undefined, current = currentHandle !== null && typeof currentHandle === 'object' ? snapshots.get(currentHandle) : undefined; if (!previous || !current || previous.domain !== current.domain || previous.witness.id !== current.witness.id || previous.witness.updatedAt !== current.witness.updatedAt) throw new Error(); const a = previous.artifact.recipeSnapshot.steps.filter((s) => s.type !== 'export'), b = current.artifact.recipeSnapshot.steps.filter((s) => s.type !== 'export'); const exact = lcs(a.map(semantic), b.map(semantic)); const pairedA = new Set<number>(), pairedB = new Set<number>(); for (const pair of exact) { const [i, j] = pair.split(':').map(Number); pairedA.add(i!); pairedB.add(j!); }
    const byStableA = new Map<string, number[]>(); a.forEach((step, i) => { if (!pairedA.has(i)) { const key = stable(step); byStableA.set(key, [...(byStableA.get(key) ?? []), i]); } }); const changes: Array<{ change: AiTreatmentPlanComparisonChange; label: string; ordinal: number }> = [];
    b.forEach((step, j) => { if (pairedB.has(j)) return; const candidates = byStableA.get(stable(step)); const i = candidates?.shift(); if (i === undefined) changes.push({ change: 'added', label: safeLabel(step), ordinal: j + 1 }); else changes.push({ change: semantic(a[i]!) === semantic(step) ? 'reordered' : 'replaced', label: safeLabel(step), ordinal: j + 1 }); }); a.forEach((step, i) => { if (!pairedA.has(i) && !(byStableA.get(stable(step)) ?? []).includes(i)) return; if (!pairedA.has(i)) changes.push({ change: 'removed', label: safeLabel(step), ordinal: i + 1 }); });
    const oldIds = new Set(previous.artifact.selectedProjectRefIds), nowIds = new Set(current.artifact.selectedProjectRefIds); const count = (w: ProjectWitness, ids: Set<string>, kind: 'handle' | 'snapshot') => w.documents.filter((d) => ids.has(d.id) && d.source === kind).length; const promptChanged = previous.origin.prompt === null || current.origin.prompt === null ? 'unknown' as const : previous.origin.prompt !== current.origin.prompt; const effortChanged = previous.origin.effort === null || current.origin.effort === null ? 'unknown' as const : previous.origin.effort !== current.origin.effort; const originChanges = { planChanged: previous.origin.plan !== current.origin.plan, promptChanged, effortChanged }; const representativeChanged = previous.representativeTargetId === null || current.representativeTargetId === null ? 'unknown' as const : previous.representativeTargetId !== current.representativeTargetId; const targets = { retained: [...oldIds].filter((x) => nowIds.has(x)).length, added: [...nowIds].filter((x) => !oldIds.has(x)).length, removed: [...oldIds].filter((x) => !nowIds.has(x)).length, representativeChanged }; const result: AiTreatmentPlanComparisonResult = { kind: 'ai-treatment-plan-comparison-result', changes: frozen(changes.map((x) => frozen(x))), origin: frozen(originChanges), overall: changes.length || targets.added || targets.removed || originChanges.planChanged || originChanges.promptChanged === true || originChanges.effortChanged === true || representativeChanged === true ? 'changed' : 'unchanged', sources: frozen({ previousHandles: count(previous.witness, oldIds, 'handle'), previousSnapshots: count(previous.witness, oldIds, 'snapshot'), currentHandles: count(current.witness, nowIds, 'handle'), currentSnapshots: count(current.witness, nowIds, 'snapshot') }), targets: frozen(targets) }; const output = deepFreeze(result); comparisons.add(output); return frozen({ comparison: output, errors: frozen([]) });
  } catch { return frozen({ comparison: null, errors: frozen([FAIL]) }); }
}
