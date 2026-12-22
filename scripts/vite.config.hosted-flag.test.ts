// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build, type ConfigEnv, type UserConfig } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';

const directories: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

/** Builds a small app with vite.config.ts's own defines and minifier. It reads the flag both ways the editor does: per
 * key (HostedAccessGate, MenuBar, SyncControls) and off the whole `import.meta.env` object (hostedAccessConfig). */
async function buildWithFlag(shell: string | undefined, file?: string) {
  vi.stubEnv('VITE_HOSTED_ACCESS_ENABLED', shell);
  vi.stubEnv('VITE_AGENTIC_BUILD', undefined);
  vi.resetModules();
  const { default: config } = await import('../vite.config') as unknown as { default: (env: ConfigEnv) => UserConfig };
  const { define, build: options } = config({ command: 'build', mode: 'production' });
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'gimpshop-hosted-flag-')));
  directories.push(root);
  if (file !== undefined) writeFileSync(join(root, '.env.production.local'), `VITE_HOSTED_ACCESS_ENABLED=${file}\n`);
  writeFileSync(join(root, 'hosted.js'), "export const sdk = 'hosted-sdk-marker';\n");
  writeFileSync(join(root, 'entry.js'), `const hosted = import.meta.env.VITE_HOSTED_ACCESS_ENABLED?.trim().toLowerCase() === 'true';
    const gate = hosted ? () => import('./hosted.js') : null;
    const read = env => typeof env.VITE_HOSTED_ACCESS_ENABLED === 'string' && env.VITE_HOSTED_ACCESS_ENABLED.trim().toLowerCase() === 'true';
    console.log(JSON.stringify({ gate: gate !== null, config: read(import.meta.env) }));\n`);
  await build({ root, configFile: false, logLevel: 'silent', mode: 'production', define,
    build: { minify: options?.minify, terserOptions: options?.terserOptions, modulePreload: false,
      rollupOptions: { input: join(root, 'entry.js'), output: { entryFileNames: 'entry.mjs', chunkFileNames: '[name].mjs' } } } });
  const dist = join(root, 'dist');
  const shipped = readdirSync(dist).some(name => readFileSync(join(dist, name), 'utf8').includes('hosted-sdk-marker'));
  return { shipped, ...JSON.parse(execFileSync(process.execPath, [join(dist, 'entry.mjs')], { encoding: 'utf8' })) as { gate: boolean; config: boolean } };
}

const OFF = { shipped: false, gate: false, config: false };
const ON = { shipped: true, gate: true, config: true };

describe('the hosted flag at build time', () => {
  it.each([
    ['unset', undefined, undefined, OFF],
    ['empty, as CI sets it', '', undefined, OFF],
    ['empty in the shell over a hosted env file', '', 'true', OFF],
    ['true', 'true', undefined, ON],
    ['true with spaces and capitals', ' TRUE ', undefined, ON],
    // docs/HOSTED_DEPLOYMENT.md's local hosted build: only Vite reads that file, so process.env has no flag to test.
    ['set only in .env.production.local', undefined, 'true', ON],
  ] as const)('%s', async (_name, shell, file, expected) => {
    expect(await buildWithFlag(shell, file)).toEqual(expected);
  }, 60_000);

  it.each(['0', 'false', '1', 'yes'])('never turns hosted access on for %j', async (value) => {
    expect(await buildWithFlag(value)).toMatchObject({ gate: false, config: false });
  }, 60_000);
});
