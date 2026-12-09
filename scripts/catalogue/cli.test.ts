import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

const exec = promisify(execFile);

async function entry(script: string, args: string[]) {
  try {
    const result = await exec(process.execPath, ['node_modules/vite-node/vite-node.mjs', script, ...args]);
    return { ...result, code: 0 };
  } catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string };
    if (typeof failure.code !== 'number' || failure.stdout === undefined || failure.stderr === undefined) throw error;
    return { stdout: failure.stdout, stderr: failure.stderr, code: failure.code };
  }
}

// Each entry point runs scripts/catalogue/auditSet.ts runAuditSetCommand; the alias must exit like the catalogue.
const ENTRIES: [string, string, string[]][] = [
  ['catalogue:prepare', 'scripts/catalogue/cli.ts', []],
  ['method', 'scripts/method.ts', []],
];

for (const [name, script] of ENTRIES) {
  it.concurrent(`${name} audit-set with an unknown option exits 2 with the catalogue message prefix`, async () => {
    const result = await entry(script, ['audit-set', '--bogus']);
    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/^Catalogue preparation refused: Unknown option --bogus\./u);
    expect(result.stdout).toBe('');
  });

  it.concurrent(`${name} audit-set --help exits 0 and prints the usage`, async () => {
    const result = await entry(script, ['audit-set', '--help']);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('audit-set --in DIR');
  });
}
