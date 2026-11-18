import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { parseStoredGeneralImageMethodDefinition } from './methodProtocol';
import type { GeneralImageMethodDefinition } from './methodTypes';

export const PROJECT_METHOD_AUTHORING = Object.freeze({ version: 'project-method-authoring-v1', path: 'method/author', recipient: 'openai',
  calls: 4, reserveMicros: 500_000, capMicros: 2_000_000, milliseconds: 1_200_000, previewEdge: 1024, previewBytes: 2 * 1024 * 1024, wireBytes: 11 * 1024 * 1024 });

export interface ProjectMethodAuthoringPreview {
  readonly id: string;
  readonly role: 'sample';
  readonly width: number;
  readonly height: number;
  readonly dataUrl: string;
}

export interface ProjectMethodAuthoringRequest {
  readonly version: typeof PROJECT_METHOD_AUTHORING.version;
  readonly runId: string;
  readonly request: string;
  readonly samples: readonly ProjectMethodAuthoringPreview[];
  readonly recipient: typeof PROJECT_METHOD_AUTHORING.recipient;
  readonly capMicros: number;
  readonly confirmed: true;
}

export type ProjectMethodAuthoringRefusal = 'unavailable' | 'invalid' | 'already-started' | 'cap-exceeded' | 'proposal-rejected' | 'provider-failed';
const REFUSALS: readonly ProjectMethodAuthoringRefusal[] = ['unavailable', 'invalid', 'already-started', 'cap-exceeded', 'proposal-rejected', 'provider-failed'];
export interface ProjectMethodAuthoringSpend { readonly calls: number; readonly actualMicros: number; readonly unsettledMicros: number }
export interface ProjectMethodAuthoringReceipt { readonly active: boolean; readonly spend: ProjectMethodAuthoringSpend }
export type ProjectMethodAuthoringResult =
  | { readonly status: 'authored'; readonly method: Extract<GeneralImageMethodDefinition, { schema: 'general-image-method-v6' }>; readonly model: string; readonly spend: ProjectMethodAuthoringSpend }
  | { readonly status: ProjectMethodAuthoringRefusal; readonly spend: ProjectMethodAuthoringSpend };

function boundedInteger(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

export function isProjectMethodAuthoringRunId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
}

export function parseProjectMethodAuthoringRequest(raw: unknown): ProjectMethodAuthoringRequest | null {
  const record = readExactDataRecord(raw, { required: ['version', 'runId', 'request', 'samples', 'recipient', 'capMicros', 'confirmed'] });
  if (!record || record.version !== PROJECT_METHOD_AUTHORING.version || record.confirmed !== true || record.recipient !== PROJECT_METHOD_AUTHORING.recipient
    || !isProjectMethodAuthoringRunId(record.runId)
    || typeof record.request !== 'string' || !record.request.trim() || record.request.length > 500
    || !boundedInteger(record.capMicros, 1, PROJECT_METHOD_AUTHORING.capMicros)
    || !Array.isArray(record.samples) || record.samples.length < 3 || record.samples.length > 5) return null;
  const samples: ProjectMethodAuthoringPreview[] = [];
  for (const rawSample of record.samples) {
    const sample = readExactDataRecord(rawSample, { required: ['id', 'role', 'width', 'height', 'dataUrl'] });
    if (!sample || sample.id !== `sample-${samples.length + 1}` || sample.role !== 'sample'
      || !boundedInteger(sample.width, 1, PROJECT_METHOD_AUTHORING.previewEdge) || !boundedInteger(sample.height, 1, PROJECT_METHOD_AUTHORING.previewEdge)
      || typeof sample.dataUrl !== 'string' || sample.dataUrl.length > PROJECT_METHOD_AUTHORING.previewBytes
      || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(sample.dataUrl)) return null;
    samples.push({ id: sample.id, role: sample.role, width: sample.width, height: sample.height, dataUrl: sample.dataUrl });
  }
  return { version: record.version, confirmed: true, runId: record.runId, request: record.request, samples, recipient: record.recipient, capMicros: record.capMicros };
}

export function parseProjectMethodAuthoringProgress(raw: unknown): number | null {
  const event = readExactDataRecord(raw, { required: ['call'] });
  return boundedInteger(event?.call, 1, PROJECT_METHOD_AUTHORING.calls) ? event.call : null;
}

export function parseProjectMethodAuthoringSpend(raw: unknown): ProjectMethodAuthoringSpend | null {
  const accounting = readExactDataRecord(raw, { required: ['calls', 'actualMicros', 'unsettledMicros'] });
  if (!accounting || !boundedInteger(accounting.calls, 0, PROJECT_METHOD_AUTHORING.calls)
    || !boundedInteger(accounting.actualMicros, 0, Number.MAX_SAFE_INTEGER) || !boundedInteger(accounting.unsettledMicros, 0, PROJECT_METHOD_AUTHORING.capMicros)) return null;
  return { calls: accounting.calls, actualMicros: accounting.actualMicros, unsettledMicros: accounting.unsettledMicros };
}

export function parseProjectMethodAuthoringReceipt(raw: unknown): ProjectMethodAuthoringReceipt | null {
  const record = readExactDataRecord(raw, { required: ['active', 'spend'] });
  const spend = parseProjectMethodAuthoringSpend(record?.spend);
  return typeof record?.active === 'boolean' && spend ? { active: record.active, spend } : null;
}

export function parseProjectMethodAuthoringResult(raw: unknown): ProjectMethodAuthoringResult | null {
  const record = readExactDataRecord(raw, { required: ['status', 'spend'], optional: ['method', 'model'] });
  const spend = parseProjectMethodAuthoringSpend(record?.spend);
  if (!record || !spend) return null;
  if (record.status === 'authored') {
    const method = parseStoredGeneralImageMethodDefinition(record.method);
    return method?.schema === 'general-image-method-v6' && typeof record.model === 'string' && /^[a-zA-Z0-9._-]{1,100}$/.test(record.model)
      && spend.calls > 0 && spend.actualMicros <= PROJECT_METHOD_AUTHORING.capMicros && spend.unsettledMicros === 0
      ? { status: 'authored', method, model: record.model, spend } : null;
  }
  const status = REFUSALS.find(value => value === record.status);
  return status && !Object.hasOwn(record, 'method') && !Object.hasOwn(record, 'model') ? { status, spend } : null;
}
