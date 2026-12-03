import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const eslint = new ESLint({ cwd: process.cwd() });

describe('retained evidence lint boundary', () => {
  it('excludes synthetic photo fixtures from lint discovery', async () => {
    expect(await eslint.isPathIgnored('tests/fixtures/photos/heldout/metadata.ts')).toBe(true);
  });

  it('excludes archived mutation fixtures and preparation copies', async () => {
    expect(await eslint.isPathIgnored('.artifacts/retained/example/mutations/src/ui/Probe.tsx')).toBe(true);
    expect(await eslint.isPathIgnored('.artifacts/retained/example/prepared/scripts/probe.ts')).toBe(true);
  });

  it.each(['src/ui/Probe.tsx', 'scripts/probe.ts', 'tests/unit/probe.test.ts', 'eslint.config.js', 'vite.config.ts', '.artifacts/unclassified.mjs', '.artifacts/retained-sibling/probe.mjs'])('still rejects authored-code violations at %s', async filePath => {
    expect(await eslint.isPathIgnored(filePath)).toBe(false);
    const [result] = await eslint.lintText('export const probe = "value";\n', { filePath, warnIgnored: false });
    expect(result?.messages.some(message => message.ruleId === 'quotes' && message.severity === 2)).toBe(true);
  });
});
