import { isRecord } from '@/lib/guards';
import type { LocalMethodParameters } from '@/lib/automation/generalImage/methodInvocation';

export interface AutomationLayerProgramSource {
  readonly width: number;
  readonly height: number;
  readonly rgbaBase64: string;
  readonly identity: string;
  readonly revision: string;
  readonly decoder: string;
  readonly orientation: number;
  readonly profile: 'srgb';
}

export interface AutomationCompileLayerProgramRequest {
  readonly roleProgramJson?: string;
  readonly methodJson?: string;
  readonly parameters?: LocalMethodParameters;
  readonly tier?: 'browser-only' | 'paired-worker';
  /** Caller-normalized straight-alpha sRGB. Confers no document, filesystem, or provider authority. */
  readonly source: AutomationLayerProgramSource;
}

export interface AutomationRunLayerProgramRequest extends AutomationCompileLayerProgramRequest {
  readonly target?: 'preview' | 'native-keep';
}

const LAYER_PROGRAM_SOURCE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['width', 'height', 'rgbaBase64', 'identity', 'revision', 'decoder', 'orientation', 'profile'],
  properties: {
    width: { type: 'integer', minimum: 1, maximum: 16384 },
    height: { type: 'integer', minimum: 1, maximum: 16384 },
    rgbaBase64: { type: 'string', maxLength: 357913944, pattern: '^[A-Za-z0-9+/]*={0,2}$' },
    identity: { type: 'string', minLength: 1, maxLength: 256 },
    revision: { type: 'string', minLength: 1, maxLength: 256 },
    decoder: { type: 'string', minLength: 1, maxLength: 256 },
    orientation: { type: 'integer', minimum: 1, maximum: 8 },
    profile: { const: 'srgb' },
  },
} as const;

export const COMPILE_LAYER_PROGRAM_COMMAND_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['source'],
  properties: {
    roleProgramJson: { type: 'string', minLength: 1, maxLength: 200000 },
    methodJson: { type: 'string', minLength: 1, maxLength: 200000 },
    parameters: { type: 'object', maxProperties: 32, additionalProperties: { type: ['number', 'boolean', 'string'] } },
    tier: { enum: ['browser-only', 'paired-worker'] },
    source: LAYER_PROGRAM_SOURCE_SCHEMA,
  },
} as const;

export const RUN_LAYER_PROGRAM_COMMAND_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['source'],
  properties: {
    roleProgramJson: { type: 'string', minLength: 1, maxLength: 200000 },
    methodJson: { type: 'string', minLength: 1, maxLength: 200000 },
    parameters: { type: 'object', maxProperties: 32, additionalProperties: { type: ['number', 'boolean', 'string'] } },
    tier: { enum: ['browser-only', 'paired-worker'] },
    target: { enum: ['preview', 'native-keep'] },
    source: LAYER_PROGRAM_SOURCE_SCHEMA,
  },
} as const;

const SOURCE_KEYS = new Set(['width', 'height', 'rgbaBase64', 'identity', 'revision', 'decoder', 'orientation', 'profile']);
const COMPILE_KEYS = new Set(['roleProgramJson', 'methodJson', 'parameters', 'tier', 'source']);
const RUN_KEYS = new Set(['roleProgramJson', 'methodJson', 'parameters', 'tier', 'target', 'source']);

function validateBaseLayerProgramRequest(raw: unknown, allowedKeys: ReadonlySet<string>): void {
  if (!isRecord(raw) || Object.keys(raw).some(key => !allowedKeys.has(key)) || !isRecord(raw.source)) {
    throw new Error('invalid-layer-program-request');
  }
  const hasRole = raw.roleProgramJson !== undefined;
  const hasMethod = raw.methodJson !== undefined;
  if (hasRole === hasMethod) throw new Error('invalid-layer-program-request');
  if (hasRole && (typeof raw.roleProgramJson !== 'string' || !raw.roleProgramJson.length || raw.roleProgramJson.length > 200000)) {
    throw new Error('invalid-layer-program-request');
  }
  if (hasMethod && (typeof raw.methodJson !== 'string' || !raw.methodJson.length || raw.methodJson.length > 200000)) {
    throw new Error('invalid-layer-program-request');
  }
  if (raw.tier !== undefined && raw.tier !== 'browser-only' && raw.tier !== 'paired-worker') {
    throw new Error('invalid-layer-program-request');
  }
  const s = raw.source;
  if (
    Object.keys(s).some(key => !SOURCE_KEYS.has(key))
    || typeof s.width !== 'number' || !Number.isSafeInteger(s.width) || s.width < 1 || s.width > 16384
    || typeof s.height !== 'number' || !Number.isSafeInteger(s.height) || s.height < 1 || s.height > 16384
    || s.width * s.height > 64_000_000
    || s.profile !== 'srgb'
    || typeof s.orientation !== 'number' || !Number.isInteger(s.orientation) || s.orientation < 1 || s.orientation > 8
    || ['identity', 'revision', 'decoder'].some(key => typeof s[key] !== 'string' || !(s[key] as string).length || (s[key] as string).length > 256)
    || typeof s.rgbaBase64 !== 'string' || s.rgbaBase64.length !== 4 * Math.ceil((s.width * s.height * 4) / 3)
    || !/^[A-Za-z0-9+/]*={0,2}$/.test(s.rgbaBase64)
  ) {
    throw new Error('invalid-layer-program-source');
  }
  if (
    raw.parameters !== undefined
    && (
      !isRecord(raw.parameters)
      || Object.keys(raw.parameters).length > 32
      || Object.values(raw.parameters).some(value =>
        typeof value !== 'boolean' && typeof value !== 'string' && (typeof value !== 'number' || !Number.isFinite(value)))
    )
  ) {
    throw new Error('invalid-layer-program-parameters');
  }
}

export function parseCompileLayerProgramRequest(raw: unknown): AutomationCompileLayerProgramRequest {
  validateBaseLayerProgramRequest(raw, COMPILE_KEYS);
  return structuredClone(raw) as unknown as AutomationCompileLayerProgramRequest;
}

export function parseRunLayerProgramRequest(raw: unknown): AutomationRunLayerProgramRequest {
  validateBaseLayerProgramRequest(raw, RUN_KEYS);
  const target = (raw as { target?: unknown }).target;
  if (target !== undefined && target !== 'preview' && target !== 'native-keep') {
    throw new Error('invalid-layer-program-request');
  }
  return structuredClone(raw) as unknown as AutomationRunLayerProgramRequest;
}
