import { parseGeneralImageMethodRegionPreparationSummary, parseStoredGeneralImageMethodRegionPreparationSummary } from './methodRegionPreparationProtocol';
import type { GeneralImageMethodRegionPreparationSummary } from './methodRegionPreparationTypes';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { parseGeneralImageModelReceipt } from './modelRouting';
import type { GeneralImageModelReceipt } from './types';

export const GENERAL_IMAGE_QUALIFICATION_LIMITS = Object.freeze({ candidateQualificationsPerVersion: 2, expertCallsPerTask: 4 });
export const GENERAL_IMAGE_QUALIFICATION_SCHEMA = 'general-image-method-qualification-v1' as const;
export interface GeneralImageMethodQualificationScope { readonly goal: string; readonly visualRequirements: readonly Readonly<{ id: string; text: string }>[]; readonly userDirections?: readonly string[] }
type QualificationBase = Readonly<{ schema: typeof GENERAL_IMAGE_QUALIFICATION_SCHEMA; methodContentDigest: string; serviceContextDigest: string | null; scopeDigest: string; sourceDigest: string; candidateDigest: string; preparation?: GeneralImageMethodRegionPreparationSummary }>;
export type GeneralImageMethodQualification = QualificationBase & (Readonly<{ basis: 'expert'; expertReceipt: GeneralImageModelReceipt }> | Readonly<{ basis: 'human'; expertReceipt: null }>);
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
const text = (value: unknown, maximum: number): value is string => typeof value === 'string' && value.length <= maximum && value.trim().length > 0;
const budget = { maxDepth: 10, maxNodes: 300, maxStringCodeUnits: 12000, maxUtf8Bytes: 40000 };
const scopeBudget = { maxDepth: 10, maxNodes: 400, maxStringCodeUnits: 300000, maxUtf8Bytes: 1900000 };

export function parseGeneralImageMethodQualificationScope(value: unknown): GeneralImageMethodQualificationScope | null {
  const v = readExactDataRecord(value, { required: ['goal', 'visualRequirements'], optional: ['userDirections'] });
  const entries = v ? readDenseDataArray(v.visualRequirements, 6) : null;
  const directions = v?.userDirections === undefined ? [] : readDenseDataArray(v.userDirections, 32);
  if (!v || !text(v.goal, 4000) || !entries || entries.length === 0 || !directions || directions.some(direction => !text(direction, 8064))) return null;
  const requirements = entries.map(value => {
    const item = readExactDataRecord(value, { required: ['id', 'text'] });
    return item && id(item.id) && !item.id.startsWith('method-req-') && text(item.text, 300) ? { id: item.id, text: item.text } : null;
  });
  if (requirements.some(item => item === null) || new Set(requirements.map(item => item!.id)).size !== requirements.length) return null;
  return { goal: v.goal, visualRequirements: requirements as NonNullable<typeof requirements[number]>[], ...(directions.length ? { userDirections: directions as string[] } : {}) };
}
export function digestGeneralImageMethodQualificationScope(value: GeneralImageMethodQualificationScope): Promise<string> {
  const scope = parseGeneralImageMethodQualificationScope(value);
  if (!scope) throw new Error('Invalid method qualification scope.');
  return sha256Text(canonicalStableJson(scope, scopeBudget), { domain: 'general-image-method-qualification-scope-v1' });
}
export function parseStoredGeneralImageMethodQualification(value: unknown): GeneralImageMethodQualification | null {
  const v = readExactDataRecord(value, { required: ['schema', 'methodContentDigest', 'serviceContextDigest', 'scopeDigest', 'sourceDigest', 'candidateDigest', 'basis', 'expertReceipt'], optional: ['preparation'] });
  if (!v || v.schema !== GENERAL_IMAGE_QUALIFICATION_SCHEMA || !hash(v.methodContentDigest) || !(v.serviceContextDigest === null || hash(v.serviceContextDigest)) || !hash(v.scopeDigest) || !hash(v.sourceDigest) || !hash(v.candidateDigest)) return null;
  const preparation = v.preparation === undefined ? null : parseStoredGeneralImageMethodRegionPreparationSummary(v.preparation);
  if (v.preparation !== undefined && (!preparation || preparation.methodContentDigest !== v.methodContentDigest || preparation.sourceDigest !== v.sourceDigest)) return null;
  const base = { schema: GENERAL_IMAGE_QUALIFICATION_SCHEMA, methodContentDigest: v.methodContentDigest, serviceContextDigest: v.serviceContextDigest, scopeDigest: v.scopeDigest, sourceDigest: v.sourceDigest, candidateDigest: v.candidateDigest, ...(preparation ? { preparation } : {}) };
  if (v.basis === 'human' && v.expertReceipt === null) return { ...base, basis: 'human', expertReceipt: null };
  const expertReceipt = parseGeneralImageModelReceipt(v.expertReceipt);
  return v.basis === 'expert' && expertReceipt?.route === 'expert-critic' ? { ...base, basis: 'expert', expertReceipt } : null;
}
export function parseGeneralImageMethodQualification(value: unknown, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): GeneralImageMethodQualification | null {
  const parsed = parseStoredGeneralImageMethodQualification(value);
  return parsed && (!parsed.preparation || parseGeneralImageMethodRegionPreparationSummary(parsed.preparation, preparedReferenceCapability, supportSetCapability)) ? parsed : null;
}
export function matchesGeneralImageMethodQualification(value: unknown, expected: Readonly<{ methodContentDigest: string; serviceContextDigest: string | null; scopeDigest: string; preparation?: GeneralImageMethodRegionPreparationSummary; referenceWitnessDigest?: string }>, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): boolean {
  const parsed = parseGeneralImageMethodQualification(value, preparedReferenceCapability, supportSetCapability);
  return parsed !== null && (parsed.preparation?.proofRevision !== 'sam-source-reference-v1' || expected.referenceWitnessDigest === parsed.preparation.referenceWitnessDigest) && parsed.methodContentDigest === expected.methodContentDigest && parsed.serviceContextDigest === expected.serviceContextDigest && parsed.scopeDigest === expected.scopeDigest && (expected.preparation === undefined || canonicalStableJson(parsed.preparation ?? null, budget) === canonicalStableJson(expected.preparation, budget));
}
export function sameGeneralImageMethodQualification(left: unknown, right: unknown, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): boolean {
  const a = parseGeneralImageMethodQualification(left, preparedReferenceCapability, supportSetCapability); const b = parseGeneralImageMethodQualification(right, preparedReferenceCapability, supportSetCapability);
  return a !== null && b !== null && canonicalStableJson(a, budget) === canonicalStableJson(b, budget);
}

const issuedQualifications = new WeakMap<object, string>();
/** The caller owns review authority; this identity preserves its checked evidence across handoff. */
export function issueGeneralImageMethodQualification(value: unknown, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): GeneralImageMethodQualification | null {
  const parsed = parseGeneralImageMethodQualification(value, preparedReferenceCapability, supportSetCapability);
  if (!parsed) return null;
  if (parsed.basis === 'expert') {
    if (parsed.expertReceipt.usage) Object.freeze(parsed.expertReceipt.usage);
    Object.freeze(parsed.expertReceipt);
  }
  const result = Object.freeze(parsed);
  issuedQualifications.set(result, canonicalStableJson(result, budget));
  return result;
}
export function isIssuedGeneralImageMethodQualification(value: unknown): value is GeneralImageMethodQualification {
  if (!value || typeof value !== 'object') return false;
  const snapshot = issuedQualifications.get(value);
  if (!snapshot || !parseStoredGeneralImageMethodQualification(value)) return false;
  try { return canonicalStableJson(value, budget) === snapshot; } catch { return false; }
}
