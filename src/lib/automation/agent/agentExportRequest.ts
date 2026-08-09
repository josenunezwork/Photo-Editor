import type { AgentExportBackgroundV1, AgentExportFormatV1, AgentExportScopeV1 } from './agentExportAuthority';

/** Strict, non-authorizing DTO for `gimpshop.request_export`. */
export interface AgentExportRequestV1 {
  readonly background: AgentExportBackgroundV1;
  readonly count: 1;
  readonly filenamePattern: string;
  readonly filenamePrefix: string;
  readonly format: AgentExportFormatV1;
  readonly maxBytes: number;
  readonly maxPixels: number;
  readonly quality: number;
  readonly scale: number;
  readonly scope: AgentExportScopeV1;
}

const OWN = Object.prototype.hasOwnProperty;
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u;
const FORMATS = ['png', 'jpeg', 'webp', 'avif', 'tiff'] as const;
const BACKGROUNDS = ['transparent', 'white', 'black'] as const;
const SCOPES = ['document', 'active-layer', 'selection'] as const;
const KEYS = ['background', 'count', 'filenamePattern', 'filenamePrefix', 'format', 'maxBytes', 'maxPixels', 'quality', 'scale', 'scope'] as const;

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null || Object.getOwnPropertySymbols(value).length) return null;
  const keys = Object.keys(value);
  if (keys.length !== KEYS.length || !keys.every((key) => KEYS.includes(key as typeof KEYS[number]))) return null;
  for (const key of keys) { const descriptor = Object.getOwnPropertyDescriptor(value, key); if (!descriptor || !descriptor.enumerable || !OWN.call(descriptor, 'value')) return null; }
  return value as Record<string, unknown>;
}
function integer(value: unknown, min: number, max: number): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max; }
function finite(value: unknown, min: number, max: number): value is number { return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max; }
function filenameStem(value: unknown): value is string { return typeof value === 'string' && value.length >= 1 && value.length <= 80 && !value.startsWith('.') && !value.includes('/') && !value.includes('\\') && !value.includes('..') && !INVISIBLE.test(value) && value === value.normalize('NFC'); }
function pattern(value: unknown, prefix: string): value is string { return typeof value === 'string' && value.length >= prefix.length && value.length <= 160 && !INVISIBLE.test(value) && value === value.normalize('NFC') && value.startsWith(prefix) && (value.match(/\{index\}/g)?.length ?? 0) === 1 && (value.match(/\{format\}/g)?.length ?? 0) === 1 && !/\{(?!index\}|format\})/.test(value); }

/** Parsing this proposal has no I/O and creates no export authority. */
export function parseAgentExportRequestV1(value: unknown): AgentExportRequestV1 | null {
  try {
    const raw = record(value); if (!raw || raw.count !== 1 || !filenameStem(raw.filenamePrefix) || !pattern(raw.filenamePattern, raw.filenamePrefix) || !FORMATS.includes(raw.format as AgentExportFormatV1) || !BACKGROUNDS.includes(raw.background as AgentExportBackgroundV1) || !SCOPES.includes(raw.scope as AgentExportScopeV1) || !finite(raw.scale, 0.01, 8) || !finite(raw.quality, 0, 1) || !integer(raw.maxBytes, 1, 1_073_741_824) || !integer(raw.maxPixels, 1, 268_435_456)) return null;
    return Object.freeze(Object.assign(Object.create(null), { background: raw.background as AgentExportBackgroundV1, count: 1 as const, filenamePattern: raw.filenamePattern, filenamePrefix: raw.filenamePrefix, format: raw.format as AgentExportFormatV1, maxBytes: raw.maxBytes, maxPixels: raw.maxPixels, quality: raw.quality, scale: raw.scale, scope: raw.scope }));
  } catch { return null; }
}
