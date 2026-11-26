import { describe, expect, it } from 'vitest';
import { parseAutomationCommand } from './commands';
import { parseCompileLayerProgramRequest, parseRunLayerProgramRequest } from './layerProgramCommand';

const SOURCE_2X2 = {
  width: 2,
  height: 2,
  rgbaBase64: btoa(String.fromCharCode(...new Uint8Array(16).fill(255))),
  identity: 'photo-1',
  revision: 'rev-1',
  decoder: 'test-srgb',
  orientation: 1,
  profile: 'srgb' as const,
};

describe('layerProgramCommand parser', () => {
  it('accepts valid compile-layer-program and run-layer-program payloads', () => {
    const compile = parseAutomationCommand({
      command: 'compile-layer-program',
      payload: { roleProgramJson: '{"schema":"layer-program-role-template-v1"}', tier: 'browser-only', source: SOURCE_2X2 },
    });
    expect(compile.errors).toEqual([]);
    expect(compile.command?.command).toBe('compile-layer-program');

    const run = parseAutomationCommand({
      command: 'run-layer-program',
      payload: { methodJson: '{"schema":"general-image-method-v6"}', target: 'native-keep', source: SOURCE_2X2 },
    });
    expect(run.errors).toEqual([]);
    expect(run.command?.command).toBe('run-layer-program');
  });

  it('rejects ambiguous, unknown, or malformed layer program payloads fail-closed', () => {
    // Both roleProgramJson and methodJson supplied at once must fail.
    expect(() => parseCompileLayerProgramRequest({
      roleProgramJson: '{}',
      methodJson: '{}',
      source: SOURCE_2X2,
    })).toThrow('invalid-layer-program-request');

    // Neither supplied must fail.
    expect(() => parseCompileLayerProgramRequest({ source: SOURCE_2X2 })).toThrow('invalid-layer-program-request');

    // Unknown property must fail.
    expect(() => parseRunLayerProgramRequest({
      roleProgramJson: '{}',
      extra: 1,
      source: SOURCE_2X2,
    })).toThrow('invalid-layer-program-request');

    // Invalid target must fail.
    expect(() => parseRunLayerProgramRequest({
      roleProgramJson: '{}',
      target: 'disk',
      source: SOURCE_2X2,
    })).toThrow('invalid-layer-program-request');

    // Mismatched base64 length must fail.
    expect(() => parseRunLayerProgramRequest({
      roleProgramJson: '{}',
      source: { ...SOURCE_2X2, rgbaBase64: 'AAAA' },
    })).toThrow('invalid-layer-program-source');
  });
});
