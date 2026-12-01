import { parseGeneralImageFrameTransform, sameFrameSize } from './framing';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { decodeGeneralImageBytes } from './pixels';
import { parseGeneralImagePixels } from './protocol';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA as SCHEMA, GENERAL_IMAGE_DELIVERY_GATE_SCHEMA_V2 as SCHEMA_V2, GENERAL_IMAGE_DELIVERY_GATE_LIMITS as LIMITS, type GeneralImageDeliveryGateEvaluateVersion, type GeneralImageDeliveryGateStatus, type GeneralImageDeliveryGatePrepareRequest, type GeneralImageDeliveryGatePrepareResult, type GeneralImageDeliveryGateInstance, type GeneralImageDeliveryGateEvaluateRequest, type GeneralImageDeliveryGateEvaluateResult, type GeneralImageDeliveryGateCheck } from './deliveryGateTypes';

const CHECKS = ['product-hue', 'product-lettering', 'person-identity'] as const;
const FAILURES = [...CHECKS, 'dimensions'] as const;
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const taskId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
const instanceId = (value: unknown): value is string => typeof value === 'string' && /^(product|person)-\d{1,2}$/.test(value);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const version = (value: unknown): value is number => finite(value) && Number.isSafeInteger(value) && value > 0;
function uniqueList<T extends string>(value: unknown, allowed: readonly T[]): readonly T[] | null {
  const items = readDenseDataArray(value, allowed.length);
  return items && items.every((item): item is T => allowed.includes(item as T)) && new Set(items).size === items.length ? Object.freeze(items) : null;
}

export function parseGeneralImageDeliveryGateStatus(value: unknown): GeneralImageDeliveryGateStatus | null {
  const v = readExactDataRecord(value, { required: ['version', 'ready', 'segmentation', 'gateVersion'] });
  return v?.version === SCHEMA && typeof v.ready === 'boolean' && v.segmentation === (v.ready ? 'sam3.1-multiplex' : null) && version(v.gateVersion)
    ? Object.freeze({ version: SCHEMA, ready: v.ready, segmentation: v.ready ? 'sam3.1-multiplex' : null, gateVersion: v.gateVersion }) : null;
}

export function parseGeneralImageDeliveryGatePrepareRequest(value: unknown, options: { ignoreUnknownKeys?: boolean } = {}): GeneralImageDeliveryGatePrepareRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'source', 'productPrompts'], optional: ['layerProgram'], ignoreUnknownKeys: options.ignoreUnknownKeys });
  const source = v ? parseGeneralImagePixels(v.source) : null;
  const prompts = v ? readDenseDataArray(v.productPrompts, LIMITS.maxProductPrompts) : null;
  if (!v || v.version !== SCHEMA || !taskId(v.taskId) || !source || !prompts || !prompts.every((p): p is string => typeof p === 'string' && p === p.trim() && p.length > 0 && p.length <= LIMITS.maxPromptCharacters) || new Set(prompts).size !== prompts.length) return null;
  if (v.layerProgram !== undefined && v.layerProgram !== true) return null;
  return Object.freeze({ version: SCHEMA, taskId: v.taskId, source: Object.freeze(source), productPrompts: Object.freeze(prompts), ...(v.layerProgram === true ? { layerProgram: true as const } : {}) });
}

export function parseGeneralImageDeliveryGatePrepareResult(value: unknown): GeneralImageDeliveryGatePrepareResult | null {
  const v = readExactDataRecord(value, { required: ['version', 'sourceSha256', 'promptsSha256', 'instances'] });
  const items = v ? readDenseDataArray(v.instances, LIMITS.maxInstances) : null;
  if (!v || v.version !== SCHEMA || !hash(v.sourceSha256) || !hash(v.promptsSha256) || !items) return null;
  const instances: GeneralImageDeliveryGateInstance[] = [];
  for (const item of items) {
    const i = readExactDataRecord(item, { required: ['id', 'kind', 'areaFraction', 'score'] });
    if (!i || !instanceId(i.id) || (i.kind !== 'product' && i.kind !== 'person') || !i.id.startsWith(`${i.kind}-`) || !finite(i.areaFraction) || i.areaFraction <= 0 || i.areaFraction > 1 || !finite(i.score) || i.score < 0 || i.score > 1 || instances.some(instance => instance.id === i.id)) return null;
    instances.push(Object.freeze({ id: i.id, kind: i.kind, areaFraction: i.areaFraction, score: i.score }));
  }
  return Object.freeze({ version: SCHEMA, sourceSha256: v.sourceSha256, promptsSha256: v.promptsSha256, instances: Object.freeze(instances) });
}

const isEvaluateVersion = (value: unknown): value is GeneralImageDeliveryGateEvaluateVersion => value === SCHEMA || value === SCHEMA_V2;

export function parseGeneralImageDeliveryGateEvaluateRequest(value: unknown): GeneralImageDeliveryGateEvaluateRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'sourceSha256', 'promptsSha256', 'candidate', 'targetAlpha8Base64'], optional: ['frame'] });
  const candidate = v ? parseGeneralImagePixels(v.candidate) : null;
  if (!v || !isEvaluateVersion(v.version) || !taskId(v.taskId) || !hash(v.sourceSha256) || !hash(v.promptsSha256) || !candidate || !(v.targetAlpha8Base64 === null || typeof v.targetAlpha8Base64 === 'string' && decodeGeneralImageBytes(v.targetAlpha8Base64, candidate.width * candidate.height))) return null;
  const frame = v.frame === undefined ? null : parseGeneralImageFrameTransform(v.frame, false, true);
  if (v.frame !== undefined && (!frame || v.version !== SCHEMA_V2 || v.targetAlpha8Base64 !== null || !sameFrameSize(frame.output, candidate))) return null;
  return Object.freeze({ version: v.version, taskId: v.taskId, sourceSha256: v.sourceSha256, promptsSha256: v.promptsSha256, candidate: Object.freeze(candidate), targetAlpha8Base64: v.targetAlpha8Base64, ...(frame ? { frame } : {}) });
}

export function parseGeneralImageDeliveryGateEvaluateResult(value: unknown): GeneralImageDeliveryGateEvaluateResult | null {
  const v = readExactDataRecord(value, { required: ['version', 'gateVersion', 'pass', 'failures', 'measured', 'unmeasured', 'targetInstanceIds', 'products', 'people'], optional: ['failureReasons', 'notes'] });
  if (!v || !isEvaluateVersion(v.version) || !version(v.gateVersion) || typeof v.pass !== 'boolean') return null;
  // Older v1 readers use exact-key parsing without failureReasons or notes; refuse both on v1 so v1 payloads stay strictly compatible.
  if (v.version === SCHEMA && (Object.hasOwn(v, 'failureReasons') || Object.hasOwn(v, 'notes'))) return null;
  const failures = uniqueList(v.failures, FAILURES), measured = uniqueList(v.measured, CHECKS);
  const reasons = readExactDataRecord(v.unmeasured, { required: [], optional: CHECKS });
  const ids = readDenseDataArray(v.targetInstanceIds, LIMITS.maxInstances);
  if (!failures || !measured || v.pass !== (failures.length === 0) || !reasons || !ids || !ids.every(instanceId) || new Set(ids).size !== ids.length) return null;
  let failureReasons: readonly string[] | undefined;
  if (Object.hasOwn(v, 'failureReasons')) {
    const rawReasons = readDenseDataArray(v.failureReasons, LIMITS.maxFailureReasons);
    if (!rawReasons || v.pass || !rawReasons.every((item): item is string => typeof item === 'string' && item.trim().length > 0 && item.length <= LIMITS.maxFailureReasonCharacters) || new Set(rawReasons).size !== rawReasons.length) return null;
    failureReasons = Object.freeze([...rawReasons]);
  }
  let notes: readonly string[] | undefined;
  if (Object.hasOwn(v, 'notes')) {
    const rawNotes = readDenseDataArray(v.notes, LIMITS.maxNotes);
    if (!rawNotes || !rawNotes.every((item): item is string => typeof item === 'string' && item.trim().length > 0 && item.length <= LIMITS.maxNoteCharacters) || new Set(rawNotes).size !== rawNotes.length) return null;
    notes = Object.freeze([...rawNotes]);
  }
  const unmeasured: Partial<Record<GeneralImageDeliveryGateCheck, string>> = {};
  for (const key of CHECKS) {
    if (!Object.hasOwn(reasons, key)) continue;
    const reason = reasons[key];
    if (typeof reason !== 'string' || reason.trim().length === 0 || reason.length > LIMITS.maxUnmeasuredCharacters || measured.includes(key)) return null;
    unmeasured[key] = reason;
  }
  const product = v.products === null ? null : readExactDataRecord(v.products, { required: ['dePixelP95', 'ssim', 'edgeF1'] });
  const person = v.people === null ? null : readExactDataRecord(v.people, { required: ['dePixelP95', 'ssim'] });
  if (v.products !== null && (!product || !finite(product.dePixelP95) || !finite(product.ssim) || !(product.edgeF1 === null || finite(product.edgeF1)))) return null;
  if (v.people !== null && (!person || !finite(person.dePixelP95) || !finite(person.ssim))) return null;
  return Object.freeze({ version: v.version, gateVersion: v.gateVersion, pass: v.pass, failures, ...(failureReasons ? { failureReasons } : {}), ...(notes ? { notes } : {}), measured, unmeasured: Object.freeze(unmeasured), targetInstanceIds: Object.freeze(ids),
    products: product ? Object.freeze({ dePixelP95: product.dePixelP95 as number, ssim: product.ssim as number, edgeF1: product.edgeF1 as number | null }) : null,
    people: person ? Object.freeze({ dePixelP95: person.dePixelP95 as number, ssim: person.ssim as number }) : null });
}
