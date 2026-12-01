import { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/security/imageWorkerOrigin';

export function parseGeneralImagePairing(value: string): Readonly<{ origin: string; token: string }> | null {
  try {
    const url = new URL(value.trim());
    if (url.origin !== GENERAL_IMAGE_WORKER_ORIGIN || url.pathname !== '/' || url.search || url.username || url.password || !/^#[a-f0-9]{64}$/.test(url.hash)) return null;
    return { origin: url.origin, token: url.hash.slice(1) };
  } catch { return null; }
}

export const GENERAL_IMAGE_DISCOVERY_MAX_BYTES = 4096;
export type GeneralImageDiscovery = Readonly<{ version: 'engine-connect-v1'; challenge: string; proofRequired?: true }>;

/** Discovery carries only a short-lived challenge, never pairing authority or image data. */
export function parseGeneralImageDiscovery(text: string): GeneralImageDiscovery | null {
  if (text.length > GENERAL_IMAGE_DISCOVERY_MAX_BYTES || new TextEncoder().encode(text).byteLength > GENERAL_IMAGE_DISCOVERY_MAX_BYTES) return null;
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    return record.version === 'engine-connect-v1' && typeof record.challenge === 'string' && /^[a-f0-9]{64}$/.test(record.challenge)
      ? { version: record.version, challenge: record.challenge, ...(record.proofRequired === true ? { proofRequired: true } : {}) } : null;
  } catch { return null; }
}
