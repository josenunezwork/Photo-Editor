import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('./GeneralImagePhotoWarmup.tsx', import.meta.url), 'utf8');
const clientPath = '@/lib/automation/generalImage/client';

function compiled(agentic: boolean): string {
  return transformSync(source, {
    loader: 'tsx',
    define: { __AGENTIC_PROVIDERS__: String(agentic) },
    treeShaking: true,
    minifySyntax: true,
  }).code;
}

describe('photo warmup transport import boundary', () => {
  it('removes the worker client from standalone code while retaining an injected controller', () => {
    const output = compiled(false);
    expect(output).not.toContain(clientPath);
    expect(output).toContain('controller.prewarmPhoto');
  });

  it('loads the worker client dynamically in agentic code', () => {
    const output = compiled(true);
    expect(output).toContain(`import("${clientPath}")`);
    expect(output).not.toMatch(/import\s*\{[^}]*createGeneralImageWorkerClient/);
    expect(output).toContain('controller.prewarmPhoto');
  });
});
