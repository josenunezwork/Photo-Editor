import { freezeDto, readExactDataRecord } from './trust/agentAuthorityProfile';
import { MAX_PROJECT_DIMENSION, MAX_RGBA8_BUFFER_BYTES } from '../../dimensions';
export const MAX_AGENT_OBSERVATION_PROJECT_PIXELS = MAX_RGBA8_BUFFER_BYTES / 4;
export const MAX_AGENT_OBSERVATION_SAMPLER_VERSION_LENGTH = 96;
const DIGEST = /^[a-f0-9]{64}$/;
const REQUEST_KEYS = ['version', 'algorithm', 'scope', 'samplerVersion', 'documentWidth', 'documentHeight', 'baselineRevision', 'baselinePreviewDigest'] as const;
const RESULT_KEYS = [...REQUEST_KEYS, 'revision', 'previewDigest', 'metrics'] as const;
export type AgentObservationScopeV2 = 'document' | 'active-layer' | 'selection' | 'rect';
export interface AgentDocumentPixelRectV2 { readonly x: number; readonly y: number; readonly width: number; readonly height: number; }
export interface AgentSelectRectProposalV2 { readonly version: 'agent-select-rect-v2'; readonly rect: AgentDocumentPixelRectV2; readonly disposition: 'local-region-review-required'; }
export interface AgentCheckpointDiffRequestV1 { readonly version: 'checkpoint-diff-v1'; readonly algorithm: 'srgb8-rgba-absolute-v1'; readonly scope: AgentObservationScopeV2; readonly rect?: AgentDocumentPixelRectV2; readonly samplerVersion: string; readonly documentWidth: number; readonly documentHeight: number; readonly baselineRevision: number; readonly baselinePreviewDigest: string; }
/**
 * ADR 0031: the two CIEDE2000 metrics are optional additive keys — both ride
 * together or not at all, so pre-amendment receipts keep parsing byte for
 * byte. Values are basis points of ΔE00 = 100 (1 bp = 0.01 ΔE00).
 */
export interface AgentCheckpointDiffResultV1 extends AgentCheckpointDiffRequestV1 { readonly revision: number; readonly previewDigest: string; readonly metrics: Readonly<{ 'changed-pixel-coverage': number; 'mean-absolute-rgba-delta': number; 'max-absolute-rgba-delta': number; 'mean-delta-e'?: number; 'p95-delta-e'?: number }>; }
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const natural = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const digest = (v: unknown): v is string => typeof v === 'string' && DIGEST.test(v);
type Bounds = Readonly<{ width: number; height: number }>;
function validTrustedBounds(bounds: Bounds): boolean {
  return Boolean(bounds) && positive(bounds.width) && positive(bounds.height) && bounds.width <= MAX_PROJECT_DIMENSION && bounds.height <= MAX_PROJECT_DIMENSION && Number.isSafeInteger(bounds.width * bounds.height) && bounds.width * bounds.height <= MAX_AGENT_OBSERVATION_PROJECT_PIXELS;
}

export function parseAgentDocumentPixelRectV2(value: unknown, bounds: Bounds): AgentDocumentPixelRectV2 | null {
  const raw = readExactDataRecord(value, ['x', 'y', 'width', 'height']);
  if (!validTrustedBounds(bounds) || !raw || !natural(raw.x) || !natural(raw.y) || !positive(raw.width) || !positive(raw.height)) return null;
  if (raw.x > Number.MAX_SAFE_INTEGER - raw.width || raw.y > Number.MAX_SAFE_INTEGER - raw.height) return null;
  if (raw.x + raw.width > bounds.width || raw.y + raw.height > bounds.height) return null;
  return freezeDto({ x: raw.x, y: raw.y, width: raw.width, height: raw.height });
}
export function parseAgentSelectRectProposalV2(value: unknown, bounds: Bounds): AgentSelectRectProposalV2 | null {
  const raw = readExactDataRecord(value, ['version', 'rect', 'disposition']);
  if (!raw || raw.version !== 'agent-select-rect-v2' || raw.disposition !== 'local-region-review-required') return null;
  const rect = parseAgentDocumentPixelRectV2(raw.rect, bounds);
  return rect ? freezeDto({ version: 'agent-select-rect-v2', rect, disposition: 'local-region-review-required' }) : null;
}
function parseBase(value: unknown, keys: readonly string[], bounds: Bounds): Omit<AgentCheckpointDiffRequestV1, 'version'> | null {
  const raw = readExactDataRecord(value, keys);
  if (!validTrustedBounds(bounds) || !raw || raw.version !== 'checkpoint-diff-v1' || raw.algorithm !== 'srgb8-rgba-absolute-v1' || !['document', 'active-layer', 'selection', 'rect'].includes(raw.scope as string) || typeof raw.samplerVersion !== 'string' || raw.samplerVersion.length < 1 || raw.samplerVersion.length > MAX_AGENT_OBSERVATION_SAMPLER_VERSION_LENGTH || !positive(raw.documentWidth) || !positive(raw.documentHeight) || raw.documentWidth > MAX_PROJECT_DIMENSION || raw.documentHeight > MAX_PROJECT_DIMENSION || !Number.isSafeInteger(raw.documentWidth * raw.documentHeight) || raw.documentWidth * raw.documentHeight > MAX_AGENT_OBSERVATION_PROJECT_PIXELS || !natural(raw.baselineRevision) || !digest(raw.baselinePreviewDigest)) return null;
  if (raw.documentWidth !== bounds.width || raw.documentHeight !== bounds.height) return null;
  const rect = raw.scope === 'rect' ? parseAgentDocumentPixelRectV2(raw.rect, { width: raw.documentWidth, height: raw.documentHeight }) : undefined;
  if ((raw.scope === 'rect' && !rect) || (raw.scope !== 'rect' && 'rect' in raw)) return null;
  return { algorithm: 'srgb8-rgba-absolute-v1', scope: raw.scope as AgentObservationScopeV2, ...(rect ? { rect } : {}), samplerVersion: raw.samplerVersion, documentWidth: raw.documentWidth, documentHeight: raw.documentHeight, baselineRevision: raw.baselineRevision, baselinePreviewDigest: raw.baselinePreviewDigest };
}
export function parseAgentCheckpointDiffRequestV1(value: unknown, bounds: Bounds): AgentCheckpointDiffRequestV1 | null {
  const parsed = parseBase(value, [...REQUEST_KEYS, 'rect'], bounds) ?? parseBase(value, REQUEST_KEYS, bounds);
  return parsed ? freezeDto({ version: 'checkpoint-diff-v1', ...parsed }) : null;
}
export function parseAgentCheckpointDiffResultV1(value: unknown, bounds: Bounds): AgentCheckpointDiffResultV1 | null {
  const top = readExactDataRecord(value, [...RESULT_KEYS, 'rect']) ?? readExactDataRecord(value, RESULT_KEYS);
  if (!top || top.version !== 'checkpoint-diff-v1' || !natural(top.revision) || !natural(top.baselineRevision) || top.revision < top.baselineRevision || !digest(top.previewDigest)) return null;
  const baseInput = top.scope === 'rect'
    ? { version: top.version, algorithm: top.algorithm, scope: top.scope, rect: top.rect, samplerVersion: top.samplerVersion, documentWidth: top.documentWidth, documentHeight: top.documentHeight, baselineRevision: top.baselineRevision, baselinePreviewDigest: top.baselinePreviewDigest }
    : { version: top.version, algorithm: top.algorithm, scope: top.scope, samplerVersion: top.samplerVersion, documentWidth: top.documentWidth, documentHeight: top.documentHeight, baselineRevision: top.baselineRevision, baselinePreviewDigest: top.baselinePreviewDigest };
  const base = parseBase(baseInput, top.scope === 'rect' ? [...REQUEST_KEYS, 'rect'] : REQUEST_KEYS, bounds);
  const BASE_METRIC_KEYS = ['changed-pixel-coverage', 'mean-absolute-rgba-delta', 'max-absolute-rgba-delta'] as const;
  // ADR 0031: CIEDE2000 keys admitted as a pinned optional pair (both or neither).
  const metrics = readExactDataRecord(top.metrics, [...BASE_METRIC_KEYS, 'mean-delta-e', 'p95-delta-e']) ?? readExactDataRecord(top.metrics, BASE_METRIC_KEYS);
  if (!base || !metrics) return null;
  for (const item of Object.values(metrics)) if (typeof item !== 'number' || !Number.isSafeInteger(item) || item < 0 || item > 10000) return null;
  const hasDeltaE = 'mean-delta-e' in metrics;
  return freezeDto({ version: 'checkpoint-diff-v1', ...base, revision: top.revision, previewDigest: top.previewDigest, metrics: { 'changed-pixel-coverage': metrics['changed-pixel-coverage'] as number, 'mean-absolute-rgba-delta': metrics['mean-absolute-rgba-delta'] as number, 'max-absolute-rgba-delta': metrics['max-absolute-rgba-delta'] as number, ...(hasDeltaE ? { 'mean-delta-e': metrics['mean-delta-e'] as number, 'p95-delta-e': metrics['p95-delta-e'] as number } : {}) } });
}
