import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { isExactDataRecord } from '@/lib/automation/guards';
import { decodeGeneralImagePixels, generalImageByteLength } from './pixels';
import { GENERAL_IMAGE_LIMITS as LIMIT, GENERAL_IMAGE_PROTOCOL as VERSION, type GeneralImageAsset, type GeneralImageAssetInfo, type GeneralImageExperimentRequest, type GeneralImageExperimentResult, type GeneralImageJournalEntry, type GeneralImageMeasurement, type GeneralImageModelRequest, type GeneralImagePixels, type GeneralImagePreview, type GeneralImageProposal, type GeneralImageServiceRequest, type GeneralImageServiceResult, type GeneralImageWorkerStatus } from './types';

export const GENERAL_IMAGE_MAX_WIRE_BYTES = 48 * 1024 * 1024;
const text = (v: unknown, max = 4000, empty = false): v is string => typeof v === 'string' && v.length <= max && (empty || v.trim().length > 0);
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(v);
const count = (v: unknown, max = Number.MAX_SAFE_INTEGER): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max;
const strings = (v: unknown, max = 12): readonly string[] | null => {
  const values = readDenseDataArray(v, max);
  return values && values.every((item): item is string => text(item, 2000)) ? values : null;
};

export function parseGeneralImagePixels(value: unknown): GeneralImagePixels | null {
  const v = readExactDataRecord(value, { required: ['width', 'height', 'rgbaBase64'] });
  if (!v || typeof v.width !== 'number' || typeof v.height !== 'number' || typeof v.rgbaBase64 !== 'string') return null;
  const result = { width: v.width, height: v.height, rgbaBase64: v.rgbaBase64 };
  return decodeGeneralImagePixels(result) ? result : null;
}
function assetInfo(value: unknown, withPixels: boolean): GeneralImageAssetInfo | null {
  const v = readExactDataRecord(value, { required: ['id', 'name', 'role', 'width', 'height', ...(withPixels ? ['rgbaBase64'] : [])] });
  if (!v || !id(v.id) || !text(v.name, 256) || !['source', 'reference', 'mask'].includes(String(v.role)) || typeof v.width !== 'number' || typeof v.height !== 'number' || generalImageByteLength(v.width, v.height) === null) return null;
  return { id: v.id, name: v.name, role: v.role as GeneralImageAssetInfo['role'], width: v.width, height: v.height };
}
export function parseGeneralImageAsset(value: unknown): GeneralImageAsset | null {
  const info = assetInfo(value, true);
  if (!info || !isExactDataRecord(value)) return null;
  const pixels = parseGeneralImagePixels({ width: value.width, height: value.height, rgbaBase64: value.rgbaBase64 });
  return pixels ? { ...info, ...pixels } : null;
}
export function parseGeneralImageAssets(value: unknown): readonly GeneralImageAsset[] | null {
  const values = readDenseDataArray(value, LIMIT.maxAssets);
  if (!values) return null;
  const assets = values.map(parseGeneralImageAsset);
  if (assets.some((asset) => !asset)) return null;
  const result = assets as GeneralImageAsset[];
  if (new Set(result.map((asset) => asset.id)).size !== result.length || result.filter((asset) => asset.role === 'source' && asset.id === 'source').length !== 1 || result.filter((asset) => asset.role === 'source').length !== 1 || result.filter((asset) => asset.role === 'mask').length > 1 || result.reduce((sum, asset) => sum + asset.width * asset.height, 0) > LIMIT.maxTotalPixels) return null;
  const source = result.find((asset) => asset.role === 'source')!;
  if (result.some((asset) => asset.role === 'mask' && (asset.width !== source.width || asset.height !== source.height))) return null;
  return result;
}
export function parseGeneralImageProposal(value: unknown): GeneralImageProposal | null {
  if (!isExactDataRecord(value)) return null;
  switch (value.kind) {
    case 'experiment': {
      const v = readExactDataRecord(value, { required: ['kind', 'program', 'explanation'] });
      return v && text(v.program, LIMIT.maxProgramCharacters) && text(v.explanation) ? { kind: 'experiment', program: v.program, explanation: v.explanation } : null;
    }
    case 'image-edit': {
      const v = readExactDataRecord(value, { required: ['kind', 'prompt', 'sourceAssetId', 'maskAssetId', 'explanation'] });
      return v && text(v.prompt) && id(v.sourceAssetId) && (v.maskAssetId === null || id(v.maskAssetId)) && text(v.explanation) ? { kind: 'image-edit', prompt: v.prompt, sourceAssetId: v.sourceAssetId, maskAssetId: v.maskAssetId, explanation: v.explanation } : null;
    }
    case 'question': {
      const v = readExactDataRecord(value, { required: ['kind', 'question', 'options'] });
      const options = v ? strings(v.options, 4) : null;
      return v && text(v.question) && options ? { kind: 'question', question: v.question, options } : null;
    }
    case 'finish': {
      const v = readExactDataRecord(value, { required: ['kind', 'outcome', 'summary', 'unmet'] });
      const unmet = v ? strings(v.unmet) : null;
      return v && ['complete', 'partial', 'unsupported'].includes(String(v.outcome)) && text(v.summary) && unmet ? { kind: 'finish', outcome: v.outcome as 'complete' | 'partial' | 'unsupported', summary: v.summary, unmet } : null;
    }
    case 'critique': {
      const v = readExactDataRecord(value, { required: ['kind', 'verdict', 'summary', 'issues'] });
      const issues = v ? strings(v.issues) : null;
      return v && ['accept', 'revise', 'reject'].includes(String(v.verdict)) && text(v.summary) && issues ? { kind: 'critique', verdict: v.verdict as 'accept' | 'revise' | 'reject', summary: v.summary, issues } : null;
    }
    default: return null;
  }
}
function measurement(value: unknown): GeneralImageMeasurement | null {
  const v = readExactDataRecord(value, { required: ['changedPixels', 'totalPixels', 'meanAbsoluteDelta', 'maxOutsideMaskDelta', 'opaquePixels'] });
  if (!v || !count(v.totalPixels, LIMIT.maxPixels) || !count(v.changedPixels, v.totalPixels) || !count(v.opaquePixels, v.totalPixels) || typeof v.meanAbsoluteDelta !== 'number' || !Number.isFinite(v.meanAbsoluteDelta) || v.meanAbsoluteDelta < 0 || v.meanAbsoluteDelta > 255 || !(v.maxOutsideMaskDelta === null || count(v.maxOutsideMaskDelta, 255))) return null;
  return { changedPixels: v.changedPixels, totalPixels: v.totalPixels, meanAbsoluteDelta: v.meanAbsoluteDelta, maxOutsideMaskDelta: v.maxOutsideMaskDelta, opaquePixels: v.opaquePixels };
}
function journal(value: unknown): GeneralImageJournalEntry | null {
  const v = readExactDataRecord(value, { required: ['sequence', 'stage', 'summary'], optional: ['candidateId', 'measurement'] });
  if (!v || !count(v.sequence) || !['plan', 'experiment', 'review', 'question', 'failure', 'publish'].includes(String(v.stage)) || !text(v.summary, 8000) || (v.candidateId !== undefined && !id(v.candidateId))) return null;
  const measured = v.measurement === undefined ? undefined : measurement(v.measurement);
  if (measured === null) return null;
  return { sequence: v.sequence, stage: v.stage as GeneralImageJournalEntry['stage'], summary: v.summary, ...(v.candidateId === undefined ? {} : { candidateId: v.candidateId as string }), ...(measured ? { measurement: measured } : {}) };
}
function preview(value: unknown): GeneralImagePreview | null {
  const v = readExactDataRecord(value, { required: ['assetId', 'role', 'dataUrl', 'width', 'height'] });
  if (!v || !id(v.assetId) || !['source', 'reference', 'candidate'].includes(String(v.role)) || !count(v.width, 512) || !count(v.height, 512) || v.width === 0 || v.height === 0 || !text(v.dataUrl, 1_500_000) || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(v.dataUrl)) return null;
  return { assetId: v.assetId, role: v.role as GeneralImagePreview['role'], dataUrl: v.dataUrl, width: v.width, height: v.height };
}
export function parseGeneralImageModelRequest(value: unknown): GeneralImageModelRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'role', 'goal', 'assets', 'journal', 'previews', 'feedback', 'remainingExperiments', 'imageServicesAllowed', 'maxImageCostMicros'] });
  if (!v || v.version !== VERSION || !id(v.taskId) || (v.role !== 'planner' && v.role !== 'critic') || !text(v.goal, LIMIT.maxGoalCharacters) || !text(v.feedback, 16000, true) || !count(v.remainingExperiments, LIMIT.maxExperiments) || typeof v.imageServicesAllowed !== 'boolean' || !count(v.maxImageCostMicros, 100_000_000)) return null;
  const rawAssets = readDenseDataArray(v.assets, LIMIT.maxAssets); const rawJournal = readDenseDataArray(v.journal, LIMIT.maxHistory); const rawPreviews = readDenseDataArray(v.previews, LIMIT.maxAssets + 1);
  if (!rawAssets || !rawJournal || !rawPreviews) return null;
  const assets = rawAssets.map((a) => assetInfo(a, false)); const entries = rawJournal.map(journal); const previews = rawPreviews.map(preview);
  if (assets.some((a) => !a) || entries.some((e) => !e) || previews.some((p) => !p)) return null;
  return { version: VERSION, taskId: v.taskId, role: v.role, goal: v.goal, assets: assets as GeneralImageAssetInfo[], journal: entries as GeneralImageJournalEntry[], previews: previews as GeneralImagePreview[], feedback: v.feedback, remainingExperiments: v.remainingExperiments, imageServicesAllowed: v.imageServicesAllowed, maxImageCostMicros: v.maxImageCostMicros };
}
export function parseGeneralImageExperimentRequest(value: unknown): GeneralImageExperimentRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'program', 'assets'] });
  const assets = v ? parseGeneralImageAssets(v.assets) : null;
  return v && v.version === VERSION && id(v.taskId) && text(v.program, LIMIT.maxProgramCharacters) && assets ? { version: VERSION, taskId: v.taskId, program: v.program, assets } : null;
}
function numericMeasurements(value: unknown): Readonly<Record<string, number>> | null {
  if (!isExactDataRecord(value)) return null;
  const entries = Object.entries(value);
  if (entries.length > 32 || entries.some(([key, val]) => !/^[a-zA-Z0-9 _-]{1,80}$/.test(key) || typeof val !== 'number' || !Number.isFinite(val) || Math.abs(val) > 1e12)) return null;
  return Object.fromEntries(entries) as Record<string, number>;
}
export function parseGeneralImageExperimentResult(value: unknown): GeneralImageExperimentResult | null {
  const v = readExactDataRecord(value, { required: ['pixels', 'summary', 'measurements'] });
  if (!v || !text(v.summary)) return null;
  const pixels = parseGeneralImagePixels(v.pixels); const measurements = numericMeasurements(v.measurements);
  return pixels && measurements ? { pixels, summary: v.summary, measurements } : null;
}
export function parseGeneralImageServiceRequest(value: unknown): GeneralImageServiceRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'prompt', 'source', 'mask', 'maxCostMicros'] });
  if (!v || v.version !== VERSION || !id(v.taskId) || !text(v.prompt) || !count(v.maxCostMicros, 100_000_000) || v.maxCostMicros === 0) return null;
  const source = parseGeneralImageAsset(v.source); const mask = v.mask === null ? null : parseGeneralImageAsset(v.mask);
  if (!source || source.role !== 'source' || (v.mask !== null && (!mask || mask.role !== 'mask' || mask.width !== source.width || mask.height !== source.height))) return null;
  return { version: VERSION, taskId: v.taskId, prompt: v.prompt, source, mask, maxCostMicros: v.maxCostMicros };
}
export function parseGeneralImageServiceResult(value: unknown): GeneralImageServiceResult | null {
  const v = readExactDataRecord(value, { required: ['pixels', 'summary', 'measurements', 'chargedMicros', 'costStatus'] });
  if (!v || !count(v.chargedMicros, 100_000_000) || (v.costStatus !== 'upper-bound' && v.costStatus !== 'reported')) return null;
  const result = parseGeneralImageExperimentResult({ pixels: v.pixels, summary: v.summary, measurements: v.measurements });
  return result ? { ...result, chargedMicros: v.chargedMicros, costStatus: v.costStatus } : null;
}
export function parseGeneralImageWorkerStatus(value: unknown): GeneralImageWorkerStatus | null {
  const v = readExactDataRecord(value, { required: ['version', 'workerId', 'runtime', 'provider', 'model', 'providerReady', 'imageService'] });
  if (!v || v.version !== VERSION || !id(v.workerId) || (v.runtime !== 'ready' && v.runtime !== 'unavailable') || !text(v.provider, 100) || !text(v.model, 100) || typeof v.providerReady !== 'boolean') return null;
  let imageService: GeneralImageWorkerStatus['imageService'] = null;
  if (v.imageService !== null) {
    const s = readExactDataRecord(v.imageService, { required: ['provider', 'model', 'maxCostMicrosPerCall'] });
    if (!s || !text(s.provider, 100) || !text(s.model, 100) || !count(s.maxCostMicrosPerCall, 100_000_000) || s.maxCostMicrosPerCall === 0) return null;
    imageService = { provider: s.provider, model: s.model, maxCostMicrosPerCall: s.maxCostMicrosPerCall };
  }
  return { version: VERSION, workerId: v.workerId, runtime: v.runtime, provider: v.provider, model: v.model, providerReady: v.providerReady, imageService };
}
