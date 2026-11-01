import { digestGeneralImageCohortManifest } from './cohortProtocol';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { parseGeneralImageModelReceipt } from './modelRouting';
import type { GeneralImageCohortManifest, GeneralImageCohortManifestItem } from './cohortTypes';
import { GENERAL_IMAGE_COHORT_SELECTION_LIMITS as LIMIT, GENERAL_IMAGE_COHORT_SELECTION_SCHEMA as SCHEMA, GENERAL_IMAGE_COHORT_SELECTION_SHEET_SCHEMA as SHEET_SCHEMA, GENERAL_IMAGE_COHORT_SELECTION_SHEET_LIMITS as SHEET, type GeneralImageCohortCanarySelectionPolicy, type GeneralImageCohortSelectionCapability, type GeneralImageCohortSelectionCell, type GeneralImageCohortSelectionDecision, type GeneralImageCohortSelectionHint, type GeneralImageCohortSelectionModelRequest, type GeneralImageCohortSelectionModelResult, type GeneralImageCohortSelectionReceipt, type GeneralImageCohortSelectionRequest, type GeneralImageCohortSelectionReservation, type GeneralImageCohortSelectionResult, type GeneralImageCohortSelectionSheet } from './cohortSelectionTypes';

const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v);
const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const model = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9._-]{1,100}$/.test(v);
const count = (v: unknown, maximum: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= maximum;
const text = (v: unknown, maximum: number): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= maximum;
const budget = { maxDepth: 12, maxNodes: 2000, maxStringCodeUnits: 20000, maxUtf8Bytes: 60000 };
const reservationKeys = ['cohortId', 'manifestDigest', 'admissionId', 'selectionPolicyDigest', 'sheetDigest', 'inputDigest', 'routingPolicyId', 'model', 'reservedMicros', 'retainedMicros'] as const;

export function parseGeneralImageCohortSelectionSheet(value: unknown): GeneralImageCohortSelectionSheet | null {
  const v = readExactDataRecord(value, { required: ['version', 'width', 'height', 'pngSha256', 'cells'] });
  const raw = v ? readDenseDataArray(v.cells, LIMIT.members) : null;
  if (!v || v.version !== SHEET_SCHEMA || !hash(v.pngSha256) || !raw?.length || v.width !== SHEET.columns * SHEET.cellWidth || v.height !== Math.ceil(raw.length / SHEET.columns) * SHEET.cellHeight) return null;
  const cells = raw.map((value, index) => {
    const c = readExactDataRecord(value, { required: ['index', 'sourcePixelDigest', 'sourceWidth', 'sourceHeight', 'x', 'y', 'width', 'height'] });
    if (!c || c.index !== index || !hash(c.sourcePixelDigest) || !count(c.sourceWidth, 2_000_000) || c.sourceWidth < 1 || !count(c.sourceHeight, 2_000_000) || c.sourceHeight < 1 || c.sourceWidth * c.sourceHeight > 2_000_000
      || c.x !== index % SHEET.columns * SHEET.cellWidth || c.y !== Math.floor(index / SHEET.columns) * SHEET.cellHeight || c.width !== SHEET.cellWidth || c.height !== SHEET.cellHeight) return null;
    return Object.freeze({ index, sourcePixelDigest: c.sourcePixelDigest, sourceWidth: c.sourceWidth, sourceHeight: c.sourceHeight, x: c.x as number, y: c.y as number, width: SHEET.cellWidth, height: SHEET.cellHeight });
  });
  if (cells.some(cell => !cell) || new Set(cells.map(cell => cell?.sourcePixelDigest)).size !== cells.length || cells.reduce((sum, cell) => sum + (cell ? cell.sourceWidth * cell.sourceHeight : 0), 0) > 12_000_000) return null;
  return Object.freeze({ version: SHEET_SCHEMA, width: v.width, height: v.height, pngSha256: v.pngSha256, cells: Object.freeze(cells as GeneralImageCohortSelectionCell[]) });
}
export function digestGeneralImageCohortSelectionSheet(sheet: GeneralImageCohortSelectionSheet): Promise<string> {
  const parsed = parseGeneralImageCohortSelectionSheet(sheet);
  if (!parsed) throw new Error('Invalid cohort contact sheet.');
  return sha256Text(canonicalStableJson(parsed, budget), { domain: SHEET_SCHEMA });
}
export function parseGeneralImageCohortCanarySelectionPolicy(value: unknown): GeneralImageCohortCanarySelectionPolicy | null {
  const first = readExactDataRecord(value, { required: ['kind'] });
  if (first?.kind === 'first-photo') return Object.freeze({ kind: 'first-photo' });
  const v = readExactDataRecord(value, { required: ['kind', 'version', 'sheet', 'sheetDigest', 'routingPolicyId', 'model', 'modelCeilingMicros'] });
  const sheet = v ? parseGeneralImageCohortSelectionSheet(v.sheet) : null;
  return v?.kind === 'representative' && v.version === SCHEMA && sheet && hash(v.sheetDigest) && hash(v.routingPolicyId) && model(v.model) && count(v.modelCeilingMicros, 100_000_000) && v.modelCeilingMicros > 0
    ? Object.freeze({ kind: 'representative', version: SCHEMA, sheet, sheetDigest: v.sheetDigest, routingPolicyId: v.routingPolicyId, model: v.model, modelCeilingMicros: v.modelCeilingMicros }) : null;
}
export function matchesGeneralImageCohortSelectionPolicy(policy: GeneralImageCohortCanarySelectionPolicy, items: readonly GeneralImageCohortManifestItem[], routing: Pick<GeneralImageCohortManifest['routingPolicy'], 'policyId' | 'routine'>, budgets: GeneralImageCohortManifest['budgets']): boolean {
  return policy.kind === 'first-photo' || policy.sheet.cells.length === items.length && policy.routingPolicyId === routing.policyId && policy.model === routing.routine.model && policy.modelCeilingMicros === routing.routine.maxCostMicrosPerCall
    && policy.modelCeilingMicros <= budgets.modelMicros && policy.modelCeilingMicros <= budgets.totalMicros
    && policy.sheet.cells.every((cell, index) => cell.index === index && cell.sourcePixelDigest === items[index]?.sourcePixelDigest && cell.sourceWidth === items[index]?.width && cell.sourceHeight === items[index]?.height);
}
export function digestGeneralImageCohortSelectionPolicy(policy: GeneralImageCohortCanarySelectionPolicy): Promise<string> {
  const parsed = parseGeneralImageCohortCanarySelectionPolicy(policy);
  if (!parsed) throw new Error('Invalid cohort selection policy.');
  return sha256Text(canonicalStableJson(parsed, budget), { domain: 'general-image-cohort-selection-policy-v1' });
}
export function parseGeneralImageCohortSelectionCapability(value: unknown): GeneralImageCohortSelectionCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'ready'] });
  return v?.version === SCHEMA && typeof v.ready === 'boolean' ? Object.freeze({ version: SCHEMA, ready: v.ready }) : null;
}
export function decodeGeneralImageCohortSelectionPng(value: unknown): Uint8Array | null {
  if (typeof value !== 'string' || value.length < 44 || value.length > Math.ceil(SHEET.maxPngBytes / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) return null;
  try {
    const decoded = atob(value);
    if (decoded.length > SHEET.maxPngBytes || decoded.length < 33) return null;
    const bytes = Uint8Array.from(decoded, character => character.charCodeAt(0));
    const signature = [137, 80, 78, 71, 13, 10, 26, 10];
    return signature.every((byte, index) => bytes[index] === byte) && bytes[12] === 73 && bytes[13] === 72 && bytes[14] === 68 && bytes[15] === 82 ? bytes : null;
  } catch { return null; }
}
export function parseGeneralImageCohortSelectionRequest(value: unknown): GeneralImageCohortSelectionRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'cohortId', 'manifestDigest', 'admissionId', 'selectionPolicyDigest', 'sheetDigest', 'sheetPngBase64'] });
  return v?.version === 'general-image-v13' && id(v.cohortId) && hash(v.manifestDigest) && id(v.admissionId) && hash(v.selectionPolicyDigest) && hash(v.sheetDigest) && typeof v.sheetPngBase64 === 'string' && decodeGeneralImageCohortSelectionPng(v.sheetPngBase64)
    ? { version: 'general-image-v13', cohortId: v.cohortId, manifestDigest: v.manifestDigest, admissionId: v.admissionId, selectionPolicyDigest: v.selectionPolicyDigest, sheetDigest: v.sheetDigest, sheetPngBase64: v.sheetPngBase64 } : null;
}
export async function verifyGeneralImageCohortSelectionRequest(request: GeneralImageCohortSelectionRequest, manifest: GeneralImageCohortManifest): Promise<boolean> {
  const parsed = parseGeneralImageCohortSelectionRequest(request);
  const policy = manifest.canarySelectionPolicy;
  if (!parsed || policy?.kind !== 'representative' || parsed.cohortId !== manifest.cohortId || !matchesGeneralImageCohortSelectionPolicy(policy, manifest.items, manifest.routingPolicy, manifest.budgets)) return false;
  const png = decodeGeneralImageCohortSelectionPng(parsed.sheetPngBase64)!;
  const header = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return header.getUint32(16) === policy.sheet.width && header.getUint32(20) === policy.sheet.height
    && await digestGeneralImageCohortManifest(manifest) === parsed.manifestDigest && await sha256Bytes(png) === policy.sheet.pngSha256 && await digestGeneralImageCohortSelectionSheet(policy.sheet) === policy.sheetDigest && parsed.sheetDigest === policy.sheetDigest
    && await digestGeneralImageCohortSelectionPolicy(policy) === parsed.selectionPolicyDigest;
}
export function parseGeneralImageCohortSelectionDecision(value: unknown, memberCount: number): GeneralImageCohortSelectionDecision | null {
  if (!count(memberCount, LIMIT.members) || memberCount < 1) return null;
  const v = readExactDataRecord(value, { required: ['kind', 'chosenIndex', 'reason'], optional: ['groups', 'hints'] });
  if (!v || !text(v.reason, LIMIT.reason) || (v.kind === 'chosen' ? !count(v.chosenIndex, memberCount - 1) : (v.kind !== 'unsupported' && v.kind !== 'uncertain') || v.chosenIndex !== null)) return null;
  const rawGroups = v.groups === undefined ? [] : readDenseDataArray(v.groups, LIMIT.groups);
  const rawHints = v.hints === undefined ? [] : readDenseDataArray(v.hints, memberCount);
  if (!rawGroups || !rawHints) return null;
  const groups = rawGroups.map(value => {
    const g = readExactDataRecord(value, { required: ['label', 'indexes'] });
    const indexes = g ? readDenseDataArray(g.indexes, memberCount) : null;
    return g && text(g.label, LIMIT.groupLabel) && indexes?.length && indexes.every(index => count(index, memberCount - 1)) ? Object.freeze({ label: g.label, indexes: Object.freeze(indexes as number[]) }) : null;
  });
  const indexes = groups.flatMap(group => group?.indexes ?? []);
  const hints = rawHints.map(value => {
    const h = readExactDataRecord(value, { required: ['index', 'suitability', 'reason'] });
    return h && count(h.index, memberCount - 1) && (h.suitability === 'suitable' || h.suitability === 'uncertain' || h.suitability === 'unsuitable') && text(h.reason, LIMIT.hintReason)
      ? Object.freeze({ index: h.index, suitability: h.suitability, reason: h.reason }) : null;
  });
  if (groups.some(group => !group) || (groups.length > 0 && (indexes.length !== memberCount || new Set(indexes).size !== memberCount)) || hints.some(hint => !hint) || new Set(hints.map(hint => hint?.index)).size !== hints.length) return null;
  return Object.freeze({ kind: v.kind, chosenIndex: v.chosenIndex, reason: v.reason, ...(v.groups === undefined ? {} : { groups: Object.freeze(groups as NonNullable<typeof groups[number]>[]) }), ...(v.hints === undefined ? {} : { hints: Object.freeze(hints as GeneralImageCohortSelectionHint[]) }) }) as GeneralImageCohortSelectionDecision;
}
export function parseGeneralImageCohortSelectionModelResult(value: unknown, memberCount: number): GeneralImageCohortSelectionModelResult | null {
  const v = readExactDataRecord(value, { required: ['decision', 'receipt'] });
  const receipt = v ? parseGeneralImageModelReceipt(v.receipt) : null;
  const decision = v?.decision === null ? null : parseGeneralImageCohortSelectionDecision(v?.decision, memberCount);
  return v && receipt?.usage && receipt.route === 'routine' && receipt.intentEpoch === 0 && (v.decision === null || decision) ? Object.freeze({ decision, receipt }) : null;
}
export function digestGeneralImageCohortSelectionDecision(decision: GeneralImageCohortSelectionDecision): Promise<string> {
  return sha256Text(canonicalStableJson(decision, budget), { domain: 'general-image-cohort-selection-decision-v1' });
}
export function parseGeneralImageCohortSelectionReservation(value: unknown): GeneralImageCohortSelectionReservation | null {
  const v = readExactDataRecord(value, { required: reservationKeys });
  return v && id(v.cohortId) && hash(v.manifestDigest) && id(v.admissionId) && hash(v.selectionPolicyDigest) && hash(v.sheetDigest) && hash(v.inputDigest) && hash(v.routingPolicyId) && model(v.model) && count(v.reservedMicros, 100_000_000) && count(v.retainedMicros, 1_000_000_000)
    ? Object.freeze({ cohortId: v.cohortId, manifestDigest: v.manifestDigest, admissionId: v.admissionId, selectionPolicyDigest: v.selectionPolicyDigest, sheetDigest: v.sheetDigest, inputDigest: v.inputDigest, routingPolicyId: v.routingPolicyId, model: v.model, reservedMicros: v.reservedMicros, retainedMicros: v.retainedMicros }) : null;
}
export function parseGeneralImageCohortSelectionReceipt(value: unknown, memberCount: number = LIMIT.members): GeneralImageCohortSelectionReceipt | null {
  const v = readExactDataRecord(value, { required: [...reservationKeys, 'schema', 'selectionId', 'chosenIndex', 'chosenItemId', 'selectionKind', 'fallbackReason', 'decisionDigest', 'modelReceipt'] });
  const reservation = v ? parseGeneralImageCohortSelectionReservation(Object.fromEntries(reservationKeys.map(key => [key, v[key]]))) : null;
  const receipt = v ? parseGeneralImageModelReceipt(v.modelReceipt) : null;
  if (!v || !reservation || v.schema !== SCHEMA || !id(v.selectionId) || !count(memberCount, LIMIT.members) || memberCount < 1 || !count(v.chosenIndex, memberCount - 1) || !id(v.chosenItemId) || !receipt?.usage
    || receipt.taskId !== v.selectionId || receipt.intentEpoch !== 0 || receipt.route !== 'routine' || receipt.policyId !== reservation.routingPolicyId || receipt.model !== reservation.model || receipt.reservedMicros !== reservation.reservedMicros
    || reservation.reservedMicros < 1 || reservation.retainedMicros !== reservation.reservedMicros
    || (v.selectionKind === 'model-choice' ? v.fallbackReason !== null || !hash(v.decisionDigest) : v.selectionKind !== 'first-photo-fallback' || v.chosenIndex !== 0 || !['unsupported', 'uncertain', 'schema-invalid'].includes(v.fallbackReason as string) || (v.fallbackReason === 'schema-invalid' ? v.decisionDigest !== null : !hash(v.decisionDigest)))) return null;
  return Object.freeze({ ...reservation, schema: SCHEMA, selectionId: v.selectionId, chosenIndex: v.chosenIndex, chosenItemId: v.chosenItemId, selectionKind: v.selectionKind, fallbackReason: v.fallbackReason, decisionDigest: v.decisionDigest, modelReceipt: receipt }) as GeneralImageCohortSelectionReceipt;
}
export function parseGeneralImageCohortSelectionResult(value: unknown, memberCount: number = LIMIT.members): GeneralImageCohortSelectionResult | null {
  const selected = readExactDataRecord(value, { required: ['status', 'receipt', 'decision'] });
  if (selected?.status === 'selected') {
    const receipt = parseGeneralImageCohortSelectionReceipt(selected.receipt, memberCount);
    const decision = selected.decision === null ? null : parseGeneralImageCohortSelectionDecision(selected.decision, memberCount);
    if (!receipt || (receipt.fallbackReason === 'schema-invalid' ? selected.decision !== null : !decision)
      || (receipt.selectionKind === 'model-choice' ? decision?.kind !== 'chosen' || decision.chosenIndex !== receipt.chosenIndex : receipt.fallbackReason !== 'schema-invalid' && decision?.kind !== receipt.fallbackReason)) return null;
    return Object.freeze({ status: 'selected', receipt, decision });
  }
  const v = readExactDataRecord(value, { required: ['status', 'reason', 'dispatch', 'reservation'] });
  const reservation = v ? parseGeneralImageCohortSelectionReservation(v.reservation) : null;
  if (!v || v.status !== 'blocked' || !reservation || !['transport-uncertain', 'accounting-uncertain', 'stopped', 'policy-changed', 'budget-exhausted', 'provider-unavailable'].includes(v.reason as string)
    || (v.dispatch !== 'not-dispatched' && v.dispatch !== 'dispatched' && v.dispatch !== 'unknown') || (v.dispatch !== 'not-dispatched' && (reservation.reservedMicros < 1 || reservation.retainedMicros < reservation.reservedMicros)) || (v.dispatch === 'not-dispatched' && reservation.retainedMicros !== 0)) return null;
  return Object.freeze({ status: 'blocked', reason: v.reason, dispatch: v.dispatch, reservation }) as GeneralImageCohortSelectionResult;
}
export function projectGeneralImageCohortSelectionModelRequest(manifest: GeneralImageCohortManifest, selectionId: string, sheetPngBase64: string): GeneralImageCohortSelectionModelRequest | null {
  const policy = manifest.canarySelectionPolicy;
  if (policy?.kind !== 'representative' || !id(selectionId) || !matchesGeneralImageCohortSelectionPolicy(policy, manifest.items, manifest.routingPolicy, manifest.budgets) || !decodeGeneralImageCohortSelectionPng(sheetPngBase64)) return null;
  const method = manifest.method.definition;
  return Object.freeze({ selectionId, routingPolicyId: policy.routingPolicyId, model: policy.model, modelCeilingMicros: policy.modelCeilingMicros, goal: manifest.goal,
    visualRequirements: Object.freeze(manifest.visualRequirements.map(item => Object.freeze({ id: item.id, text: item.text }))),
    method: Object.freeze({ name: method.name, purpose: method.purpose, appliesWhen: method.appliesWhen, excludes: method.excludes, parameters: Object.freeze(method.parameters.map(parameter => Object.freeze(parameter.type === 'number' ? { name: parameter.name, type: parameter.type, min: parameter.min, max: parameter.max, default: parameter.default } : parameter.type === 'boolean' ? { name: parameter.name, type: parameter.type, default: parameter.default } : { name: parameter.name, type: parameter.type, maxLength: parameter.maxLength, default: parameter.default }))) }),
    sheet: Object.freeze({ dataUrl: `data:image/png;base64,${sheetPngBase64}`, width: policy.sheet.width, height: policy.sheet.height, cells: Object.freeze(policy.sheet.cells.map(({ index, x, y, width, height }) => Object.freeze({ index, x, y, width, height }))) }) });
}
export function digestGeneralImageCohortSelectionInput(manifest: GeneralImageCohortManifest): Promise<string> {
  const policy = manifest.canarySelectionPolicy;
  if (policy?.kind !== 'representative') throw new Error('Representative selection is not enabled.');
  const method = manifest.method.definition;
  return sha256Text(canonicalStableJson({ sheetDigest: policy.sheetDigest, routingPolicyId: policy.routingPolicyId, model: policy.model, modelCeilingMicros: policy.modelCeilingMicros,
    goal: manifest.goal, visualRequirements: manifest.visualRequirements, method: { name: method.name, purpose: method.purpose, appliesWhen: method.appliesWhen, excludes: method.excludes, parameters: method.parameters } }, budget), { domain: 'general-image-cohort-selection-input-v1' });
}

/** Agreement validates data only; the broker still requires its issued parent selection state. */
export async function verifyGeneralImageCohortSelectionResult(request: GeneralImageCohortSelectionRequest, manifest: GeneralImageCohortManifest, value: GeneralImageCohortSelectionResult): Promise<boolean> {
  const parsed = parseGeneralImageCohortSelectionResult(value, manifest.items.length);
  if (!parsed || !await verifyGeneralImageCohortSelectionRequest(request, manifest) || manifest.canarySelectionPolicy?.kind !== 'representative') return false;
  const receipt = parsed.status === 'selected' ? parsed.receipt : parsed.reservation;
  const policy = manifest.canarySelectionPolicy;
  if (receipt.cohortId !== request.cohortId || receipt.manifestDigest !== request.manifestDigest || receipt.admissionId !== request.admissionId || receipt.selectionPolicyDigest !== request.selectionPolicyDigest || receipt.sheetDigest !== request.sheetDigest
    || receipt.inputDigest !== await digestGeneralImageCohortSelectionInput(manifest) || receipt.routingPolicyId !== policy.routingPolicyId || receipt.model !== policy.model
    || (receipt.reservedMicros !== policy.modelCeilingMicros && !(parsed.status === 'blocked' && parsed.dispatch === 'not-dispatched' && receipt.reservedMicros === 0))) return false;
  return parsed.status === 'blocked' || parsed.receipt.chosenItemId === manifest.items[parsed.receipt.chosenIndex]?.itemId
    && (parsed.decision === null ? parsed.receipt.decisionDigest === null : await digestGeneralImageCohortSelectionDecision(parsed.decision) === parsed.receipt.decisionDigest);
}

function freezeSelectionData<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freezeSelectionData(child);
    Object.freeze(value);
  }
  return value;
}
const issuedSelectionResults = new WeakMap<object, string>();
/** The host issues only after current request/result and accounting checks; stored JSON remains inert. */
export function issueGeneralImageCohortSelectionResult(value: unknown, memberCount: number = LIMIT.members): GeneralImageCohortSelectionResult | null {
  const parsed = parseGeneralImageCohortSelectionResult(value, memberCount);
  if (!parsed) return null;
  const issued = freezeSelectionData(parsed);
  issuedSelectionResults.set(issued, canonicalStableJson(issued, budget));
  return issued;
}
export function isIssuedGeneralImageCohortSelectionResult(value: unknown): value is GeneralImageCohortSelectionResult {
  if (value === null || typeof value !== 'object') return false;
  const snapshot = issuedSelectionResults.get(value);
  try { return snapshot !== undefined && canonicalStableJson(value, budget) === snapshot; } catch { return false; }
}
