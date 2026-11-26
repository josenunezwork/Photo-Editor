import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { AutomationLayerProgramSource } from '@/lib/automation/recipe/layerProgramCommand';
import { handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import {
  compileAutomationLayerProgram,
  runAutomationLayerProgram,
} from './layerProgramAutomation';
import { buildCatalogueFramingRoleProgram } from './roleProgram';

function makeProductSource(width = 64, height = 64): AutomationLayerProgramSource {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const inSubject = x >= 14 && x < width - 14 && y >= 12 && y < height - 12;
      data[p] = inSubject ? 70 : 255;
      data[p + 1] = inSubject ? 105 : 255;
      data[p + 2] = inSubject ? 145 : 255;
      data[p + 3] = 255;
    }
  }
  return {
    width,
    height,
    rgbaBase64: Buffer.from(data).toString('base64'),
    identity: 'sku-001.png',
    revision: 'rev-1',
    decoder: 'test-rgba8',
    orientation: 1,
    profile: 'srgb',
  };
}

describe('layerProgramAutomation', () => {
  it('compiles and runs a RoleProgram JSON at 0 tokens/calls/spend and returns a verified PNG digest', async () => {
    const roleProgram = buildCatalogueFramingRoleProgram({
      name: 'Detached 120px Square',
      width: 120,
      height: 120,
      margin: 0.1,
      background: [255, 255, 255],
      removeCornerMarks: false,
      shadow: 'remove',
    });
    const roleProgramJson = JSON.stringify(roleProgram);
    const source = makeProductSource(64, 64);

    const compiled = await compileAutomationLayerProgram({
      roleProgramJson,
      source,
      tier: 'browser-only',
    });
    expect(compiled.tokensUsed).toBe(0);
    expect(compiled.providerCalls).toBe(0);
    expect(compiled.templateDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(compiled.program.reframe?.kind).toBe('frame');
    expect(compiled.boundRoles).toMatchObject({ subject: 'subject' });

    const ran = await runAutomationLayerProgram({
      roleProgramJson,
      source,
      tier: 'browser-only',
      target: 'native-keep',
    });
    expect(ran.tokensUsed).toBe(0);
    expect(ran.providerCalls).toBe(0);
    expect(ran.spendMicros).toBe(0);
    expect(ran.templateDigest).toBe(compiled.templateDigest);
    expect(ran.output.width).toBe(120);
    expect(ran.output.height).toBe(120);

    const pngBytes = new Uint8Array(Buffer.from(ran.output.pngBase64, 'base64'));
    // Valid PNG magic header.
    expect(Array.from(pngBytes.subarray(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(ran.output.sha256).toBe(await sha256Bytes(pngBytes));
    expect(ran.measurement.subjectFound).toBe(true);
  });

  it('compiles and runs a saved v6 methodJson with parameters at 0 tokens/calls/spend', async () => {
    const saved = await handBuiltMethodVersion({
      name: 'Saved v6 Square',
      request: '100 x 100 px square on white',
      size: { width: 100, height: 100 },
      margin: 0.08,
      background: '#ffffff',
      shadow: 'remove',
      logos: { policy: 'remove' },
    });
    const methodJson = JSON.stringify(saved.definition);
    const source = makeProductSource(64, 64);

    const compiled = await compileAutomationLayerProgram({
      methodJson,
      source,
      tier: 'paired-worker',
    });
    expect(compiled.tokensUsed).toBe(0);
    expect(compiled.providerCalls).toBe(0);
    expect(compiled.program.reframe).toMatchObject({ kind: 'frame', width: 100, height: 100 });

    const ran = await runAutomationLayerProgram({
      methodJson,
      source,
      target: 'preview',
    });
    expect(ran.tokensUsed).toBe(0);
    expect(ran.providerCalls).toBe(0);
    expect(ran.spendMicros).toBe(0);
    expect(ran.output.width).toBe(100);
    expect(ran.output.height).toBe(100);
  });

  it('fails closed on duplicate JSON keys, missing/ambiguous templates, or malformed source payloads', async () => {
    const source = makeProductSource(16, 16);
    const roleProgram = buildCatalogueFramingRoleProgram({
      name: 'Check',
      width: 32,
      height: 32,
      margin: 0.1,
      background: [255, 255, 255],
      removeCornerMarks: false,
      shadow: 'remove',
    });

    // Neither roleProgramJson nor methodJson.
    await expect(compileAutomationLayerProgram({ source })).rejects.toThrow('invalid-layer-program-request');
    // Both roleProgramJson and methodJson.
    await expect(compileAutomationLayerProgram({
      roleProgramJson: JSON.stringify(roleProgram),
      methodJson: '{}',
      source,
    })).rejects.toThrow('invalid-layer-program-request');
    // Duplicate keys in roleProgramJson.
    await expect(compileAutomationLayerProgram({
      roleProgramJson: '{"schema":"layer-program-role-template-v1","schema":"layer-program-role-template-v1"}',
      source,
    })).rejects.toThrow('invalid-role-program');
    // Duplicate keys in methodJson.
    await expect(compileAutomationLayerProgram({
      methodJson: '{"a":1,"a":2}',
      source,
    })).rejects.toThrow('invalid-method-json');
    // Invalid RoleProgram structure.
    await expect(compileAutomationLayerProgram({
      roleProgramJson: '{"notAProgram":true}',
      source,
    })).rejects.toThrow('invalid-role-program');
    // Mismatched source rgbaBase64 length.
    await expect(runAutomationLayerProgram({
      roleProgramJson: JSON.stringify(roleProgram),
      source: { ...source, rgbaBase64: 'AAAA' },
    })).rejects.toThrow('invalid-layer-program-source');
    // Invalid target.
    await expect(runAutomationLayerProgram({
      roleProgramJson: JSON.stringify(roleProgram),
      source,
      target: 'invalid' as 'preview',
    })).rejects.toThrow('invalid-layer-program-request');
  });
});
