import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_DISCOVERY_MAX_BYTES, parseGeneralImageDiscovery, parseGeneralImagePairing } from './discovery';
import { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/security/imageWorkerOrigin';

const discovery = { version: 'engine-connect-v1', challenge: 'b'.repeat(64) };

describe('engine discovery parser', () => {
  it('accepts the discovery challenge without creating pairing authority', () => {
    expect(parseGeneralImageDiscovery(JSON.stringify(discovery))).toEqual(discovery);
    expect(parseGeneralImageDiscovery(JSON.stringify({ ...discovery, futureField: true }))).toEqual(discovery);
  });

  it('preserves a worker’s requirement for out-of-band proof', () => {
    const requiresProof = { ...discovery, proofRequired: true };
    expect(parseGeneralImageDiscovery(JSON.stringify(requiresProof))).toEqual(requiresProof);
  });

  it.each(['{', 'null', '[]', '42', '{}', JSON.stringify({ ...discovery, challenge: 'b'.repeat(63) }), JSON.stringify({ ...discovery, challenge: 'B'.repeat(64) }), JSON.stringify({ ...discovery, challenge: 1 })])('refuses malformed discovery %s', text => {
    expect(parseGeneralImageDiscovery(text)).toBeNull();
  });

  it('refuses a different discovery version', () => {
    expect(parseGeneralImageDiscovery(JSON.stringify({ ...discovery, version: 'engine-connect-v2' }))).toBeNull();
  });

  it('bounds the response in UTF-8 bytes, including ignored fields', () => {
    const text = JSON.stringify(discovery);
    expect(parseGeneralImageDiscovery(text.padEnd(GENERAL_IMAGE_DISCOVERY_MAX_BYTES))).toEqual(discovery);
    expect(parseGeneralImageDiscovery(text.padEnd(GENERAL_IMAGE_DISCOVERY_MAX_BYTES + 1))).toBeNull();
    const unicode = JSON.stringify({ ...discovery, extra: 'é'.repeat(GENERAL_IMAGE_DISCOVERY_MAX_BYTES / 2) });
    expect(unicode.length).toBeLessThan(GENERAL_IMAGE_DISCOVERY_MAX_BYTES);
    expect(parseGeneralImageDiscovery(unicode)).toBeNull();
  });

  it('admits pairing only for the same numeric loopback origin', () => {
    const token = 'c'.repeat(64);
    expect(parseGeneralImagePairing(`${GENERAL_IMAGE_WORKER_ORIGIN}#${token}`)).toEqual({ origin: GENERAL_IMAGE_WORKER_ORIGIN, token });
    for (const address of [`https://remote.example/#${token}`, `http://localhost:48732/#${token}`, `${GENERAL_IMAGE_WORKER_ORIGIN}/path#${token}`, `${GENERAL_IMAGE_WORKER_ORIGIN}/?token=${token}`]) {
      expect(parseGeneralImagePairing(address)).toBeNull();
    }
  });
});
