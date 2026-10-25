import { describe, expect, it } from 'vitest';

import { createGeneralImageWorkerService, type GeneralImageWorkerService } from './service';

describe('general image worker pairing service', () => {
  it('creates only a 64-hex fragment pairing URI', () => {
    const service: GeneralImageWorkerService = createGeneralImageWorkerService({ token: 'a'.repeat(64), backend: { status: async () => ({ version: 'general-image-v2', workerId: 'worker', runtime: 'ready', provider: 'test', model: 'test', providerReady: true, imageService: null }), propose: async () => ({ kind: 'finish', outcome: 'unsupported', summary: 'x', unmet: [] }), imageEdit: async () => ({ pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, summary: 'x', measurements: {}, chargedMicros: 1, costStatus: 'upper-bound' }) }, runner: { available: async () => true, experiment: async () => ({ kind: 'candidate', pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, report: { summary: 'x', measurements: {} } }), cancel: async () => undefined } });
    expect(service.pairUri).toBe('http://127.0.0.1:48732#' + 'a'.repeat(64));
    expect(() => createGeneralImageWorkerService({ token: 'bad', backend: {} as never, runner: {} as never })).toThrow();
  });
});
