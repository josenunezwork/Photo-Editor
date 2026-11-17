import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('./GeneralImagePhotoWarmup.tsx', import.meta.url), 'utf8');
const connectionSource = readFileSync(new URL('./generalImageConnection.ts', import.meta.url), 'utf8');
const probeSource = readFileSync(new URL('./runEngineProbe.ts', import.meta.url), 'utf8');
const probeClientSource = readFileSync(new URL('./generalImageConnectionProbe.ts', import.meta.url), 'utf8');
const clientPath = '@/lib/automation/generalImage/client';

function compiled(input: string, agentic: boolean): string {
  return transformSync(input, {
    loader: 'tsx',
    define: { __AGENTIC_PROVIDERS__: String(agentic) },
    treeShaking: true,
    minifySyntax: true,
  }).code;
}

describe('photo warmup transport import boundary', () => {
  it('removes the worker client from standalone code while retaining an injected controller', () => {
    const output = compiled(source, false);
    expect(output).not.toContain(clientPath);
    expect(output).toContain('controller.prewarmPhoto');
    expect(compiled(connectionSource, false)).not.toContain(clientPath);
    expect(compiled(probeSource, false)).not.toContain(clientPath);
    expect(compiled(probeClientSource, false)).not.toContain('new Worker');
  });

  it('loads the worker client dynamically in agentic code', () => {
    const output = compiled(source, true);
    expect(output).toContain(`import("${clientPath}")`);
    expect(output).not.toMatch(/import\s*\{[^}]*createGeneralImageWorkerClient/);
    expect(output).toContain('controller.prewarmPhoto');
    const connectionOutput = compiled(probeSource, true);
    expect(connectionOutput).toContain(`import("${clientPath}")`);
    expect(connectionOutput).not.toMatch(/import\s*\{[^}]*createGeneralImageWorkerClient\s*\}\s*from/);
  });
});
