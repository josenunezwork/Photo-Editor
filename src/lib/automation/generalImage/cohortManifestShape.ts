import { parseGeneralImageCohortCanarySelectionPolicy, matchesGeneralImageCohortSelectionPolicy } from './cohortSelectionProtocol';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { parseGeneralImageMethodInvocation, parseGeneralImageMethodVersion, validateGeneralImageMethodInvocation, validateGeneralImageMethodPreparationInvocation } from './methodProtocol';
import { parseGeneralImageImageServiceDescriptor } from './protocol';
import { GENERAL_IMAGE_COHORT_LIMITS as LIMIT, type GeneralImageCohortBudgets, type GeneralImageCohortManifest, type GeneralImageCohortManifestItem, type GeneralImageStoredCohortManifest } from './cohortTypes';

const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v);
const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const count = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max;
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
export const COHORT_MANIFEST_JSON_BUDGET = Object.freeze({ maxDepth: 16, maxNodes: 8000, maxStringCodeUnits: 140000, maxUtf8Bytes: 400000 });
const budget = COHORT_MANIFEST_JSON_BUDGET;

export function parseGeneralImageCohortBudgets(value: unknown): GeneralImageCohortBudgets | null {
  const v = readExactDataRecord(value, { required: ['modelMicros', 'imageMicros', 'totalMicros'] });
  return v && count(v.modelMicros, 1_000_000_000) && v.modelMicros > 0 && count(v.imageMicros, 1_000_000_000) && count(v.totalMicros, 1_000_000_000) && v.totalMicros > 0 ? { modelMicros: v.modelMicros, imageMicros: v.imageMicros, totalMicros: v.totalMicros } : null;
}
export function parseCohortManifestShape<Policy extends GeneralImageStoredCohortManifest['routingPolicy']>(value: unknown, parsePolicy: (value: unknown) => Policy | null): (Omit<GeneralImageCohortManifest, 'routingPolicy'> & Readonly<{ routingPolicy: Policy }>) | null {
  try { canonicalStableJson(value, budget); } catch { return null; }
  const v = readExactDataRecord(value, { required: ['cohortId', 'items', 'method', 'goal', 'visualRequirements', 'sharePreviews', 'shareImageService', 'imageService', 'serviceContextDigest', 'routingPolicy', 'budgets'], optional: ['canarySelectionPolicy'] });
  const method = v ? parseGeneralImageMethodVersion(v.method) : null;
  const routingPolicy = v ? parsePolicy(v.routingPolicy) : null;
  const budgets = v ? parseGeneralImageCohortBudgets(v.budgets) : null;
  const imageService = v?.imageService === null ? null : parseGeneralImageImageServiceDescriptor(v?.imageService);
  const items = v ? readDenseDataArray(v.items, LIMIT.maxItems) : null;
  const requirements = v ? readDenseDataArray(v.visualRequirements, 6) : null;
  if (!v || !id(v.cohortId) || !method || !routingPolicy || !budgets || !text(v.goal, 4000) || v.sharePreviews !== true || typeof v.shareImageService !== 'boolean' || !items || items.length === 0 || !requirements || requirements.length === 0 || method.definition.referenceSlots.length !== 0) return null;
  const artifact = method.definition.artifact;
  if (artifact.kind === 'composition' || (artifact.kind === 'image-service' && ((artifact.target !== 'task-allowed-area' && !(method.definition.schema === 'general-image-method-v3' && artifact.target === 'region-required')) || v.shareImageService !== true || !imageService || !hash(v.serviceContextDigest))) || (artifact.kind === 'python' && (v.shareImageService !== false || v.imageService !== null || v.serviceContextDigest !== null))) return null;
  const parsedItems = items.map(item => {
    const x = readExactDataRecord(item, { required: ['itemId', 'sourcePixelDigest', 'width', 'height', 'invocation', 'invocationDigest'] });
    const invocation = x ? parseGeneralImageMethodInvocation(x.invocation) : null;
    return x && id(x.itemId) && hash(x.sourcePixelDigest) && count(x.width, LIMIT.maxPixelsPerItem) && x.width > 0 && count(x.height, LIMIT.maxPixelsPerItem) && x.height > 0 && x.width * x.height <= LIMIT.maxPixelsPerItem && invocation && invocation.referenceBindings.length === 0 && invocation.targetRegionId === undefined && (method.definition.schema === 'general-image-method-v3' ? validateGeneralImageMethodPreparationInvocation(method.definition, invocation) : validateGeneralImageMethodInvocation(method.definition, invocation, [])) && hash(x.invocationDigest) ? { itemId: x.itemId, sourcePixelDigest: x.sourcePixelDigest, width: x.width, height: x.height, invocation, invocationDigest: x.invocationDigest } : null;
  });
  const parsedRequirements = requirements.map(value => { const x = readExactDataRecord(value, { required: ['id', 'text'] }); return x && id(x.id) && !x.id.startsWith('method-req-') && text(x.text, 300) ? { id: x.id, text: x.text } : null; });
  if (parsedItems.some(item => !item) || parsedRequirements.some(item => !item)) return null;
  const validItems = parsedItems as GeneralImageCohortManifestItem[]; const validRequirements = parsedRequirements as NonNullable<typeof parsedRequirements[number]>[];
  if (new Set(validItems.map(item => item.itemId)).size !== validItems.length || new Set(validItems.map(item => item.sourcePixelDigest)).size !== validItems.length || validItems.reduce((sum, item) => sum + item.width * item.height, 0) > LIMIT.maxTotalPixels || new Set(validRequirements.map(item => item.id)).size !== validRequirements.length) return null;
  const canarySelectionPolicy = v.canarySelectionPolicy === undefined ? null : parseGeneralImageCohortCanarySelectionPolicy(v.canarySelectionPolicy);
  if (v.canarySelectionPolicy !== undefined && (!canarySelectionPolicy || !matchesGeneralImageCohortSelectionPolicy(canarySelectionPolicy, validItems, routingPolicy, budgets))) return null;
  return { cohortId: v.cohortId, ...(canarySelectionPolicy ? { canarySelectionPolicy } : {}), items: validItems, method, goal: v.goal, visualRequirements: validRequirements, sharePreviews: true, shareImageService: v.shareImageService, imageService, serviceContextDigest: v.serviceContextDigest as string | null, routingPolicy, budgets };
}
