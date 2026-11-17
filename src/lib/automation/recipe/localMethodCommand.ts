import { isRecord } from '@/lib/guards';
import type { LocalMethodParameters } from '@/lib/automation/generalImage/methodInvocation';

export interface AutomationLocalMethodRequest {
  readonly methodJson: string;
  readonly parameters?: LocalMethodParameters;
  /** Caller-normalized straight-alpha sRGB. These witnesses confer no document or publication authority. */
  readonly source: {
    readonly width: number; readonly height: number; readonly rgbaBase64: string;
    readonly identity: string; readonly revision: string; readonly decoder: string;
    readonly orientation: number; readonly profile: 'srgb';
  };
}
export const LOCAL_METHOD_COMMAND_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['methodJson', 'source'],
  properties: {
    methodJson: { type: 'string', minLength: 1, maxLength: 200000 },
    parameters: { type: 'object', maxProperties: 32, additionalProperties: { type: ['number', 'boolean', 'string'] } },
    source: { type: 'object', additionalProperties: false,
      required: ['width', 'height', 'rgbaBase64', 'identity', 'revision', 'decoder', 'orientation', 'profile'],
      properties: {
        width: { type: 'integer', minimum: 1, maximum: 16384 }, height: { type: 'integer', minimum: 1, maximum: 16384 },
        rgbaBase64: { type: 'string', maxLength: 357913944, pattern: '^[A-Za-z0-9+/]*={0,2}$' },
        identity: { type: 'string', minLength: 1, maxLength: 256 }, revision: { type: 'string', minLength: 1, maxLength: 256 },
        decoder: { type: 'string', minLength: 1, maxLength: 256 }, orientation: { type: 'integer', minimum: 1, maximum: 8 }, profile: { const: 'srgb' },
      },
    },
  },
} as const;

export function parseLocalMethodRequest(raw: unknown): AutomationLocalMethodRequest {
  if (!isRecord(raw) || Object.keys(raw).some(k => !['methodJson', 'parameters', 'source'].includes(k))
    || typeof raw.methodJson !== 'string' || !raw.methodJson.length || raw.methodJson.length > 200000 || !isRecord(raw.source)) throw new Error('invalid-local-method-request');
  const s = raw.source;
  if (Object.keys(s).some(k => !['width', 'height', 'rgbaBase64', 'identity', 'revision', 'decoder', 'orientation', 'profile'].includes(k))
    || typeof s.width !== 'number' || !Number.isSafeInteger(s.width) || s.width < 1 || s.width > 16384
    || typeof s.height !== 'number' || !Number.isSafeInteger(s.height) || s.height < 1 || s.height > 16384
    || s.width * s.height > 64_000_000 || s.profile !== 'srgb'
    || typeof s.orientation !== 'number' || !Number.isInteger(s.orientation) || s.orientation < 1 || s.orientation > 8
    || ['identity', 'revision', 'decoder'].some(k => typeof s[k] !== 'string' || !(s[k] as string).length || (s[k] as string).length > 256)
    || typeof s.rgbaBase64 !== 'string' || s.rgbaBase64.length !== 4 * Math.ceil(s.width * s.height * 4 / 3)
    || !/^[A-Za-z0-9+/]*={0,2}$/.test(s.rgbaBase64)) throw new Error('invalid-local-method-source');
  if (raw.parameters !== undefined && (!isRecord(raw.parameters) || Object.keys(raw.parameters).length > 32
    || Object.values(raw.parameters).some(v => typeof v !== 'boolean' && typeof v !== 'string' && (typeof v !== 'number' || !Number.isFinite(v))))) throw new Error('invalid-local-method-parameters');
  return structuredClone(raw) as unknown as AutomationLocalMethodRequest;
}
