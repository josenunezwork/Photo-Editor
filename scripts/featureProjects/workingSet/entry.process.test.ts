import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { repo, checkSource, workingSetIdentity } from './source';
import { entryEnvironment } from './entry.mjs';

const clean = () => ({ HOME: process.env.HOME, PATH: process.env.PATH });
describe('supervised native entry admission', () => {
  let root: string, original: Buffer;
  beforeAll(async () => {
    root = await mkdtemp(join(await realpath(tmpdir()), 'working-entry-'));
    await mkdir(join(root, 'scripts/featureProjects/workingSet'), { recursive: true });
    await mkdir(join(root, 'node_modules/vite-node'), { recursive: true });
    for (const name of ['editor-source.json', 'entry-runtime.json']) await cp(join(repo, 'scripts/featureProjects/workingSet', name), join(root, 'scripts/featureProjects/workingSet', name));
    for (const name of ['vite.config.ts', 'tsconfig.json', 'postcss.config.js', 'tailwind.config.js', 'package-lock.json']) await cp(join(repo, name), join(root, name));
    await cp(join(repo, 'node_modules/vite-node/vite-node.mjs'), join(root, 'node_modules/vite-node/vite-node.mjs'));
    original = await readFile(join(repo, 'package.json')); await writeFile(join(root, 'package.json'), original);
  });
  afterAll(async () => { await rm(root, { recursive: true, force: true }); });
  it('admits an unrelated script addition but refuses version, exports, files, dependencies and lifecycle drift before launch', async () => {
    const base = JSON.parse(original.toString());
    const unrelated = structuredClone(base); unrelated.scripts['unrelated:test'] = 'echo not executed';
    await writeFile(join(root, 'package.json'), JSON.stringify(unrelated));
    expect((await entryEnvironment(root, clean(), [])).env.npm_package_version).toBe(base.version);
    for (const [field, value] of [['version', '0.0.1'], ['exports', { '.': './bad.js' }], ['files', ['bad.js']], ['dependencies', {}],
      ['scripts', { ...base.scripts, 'prestudio:working-files': '' }], ['scripts', { ...base.scripts, 'poststudio:working-files': 'echo injected' }]]) {
      await writeFile(join(root, 'package.json'), JSON.stringify({ ...base, [field as string]: value }));
      await expect(entryEnvironment(root, clean(), [])).rejects.toThrow();
    }
    await writeFile(join(root, 'package.json'), original);
  });
  it('rejects injected node/dynamic-loader options and ambient lifecycle settings without fallback', async () => {
    for (const env of [{ NODE_OPTIONS: '' }, { NODE_PATH: '/tmp' }, { DYLD_INSERT_LIBRARIES: '/tmp/x' },
      { npm_lifecycle_event: 'unrelated' }, { npm_config_script_shell: '/bin/zsh' }, { npm_config_ignore_scripts: 'true' },
      { npm_config_node_options: '--import=x' }, { FEATURE_WORKING_SET_WORKER: '1' }]) {
      await expect(entryEnvironment(root, { ...clean(), ...env }, [])).rejects.toThrow('entry-refused');
    }
    await expect(entryEnvironment(root, clean(), ['--import=x'])).rejects.toThrow('entry-refused');
  });
  it('refuses a changed config or nearer resolution scope before invoking the worker', async () => {
    const config = await readFile(join(root, 'vite.config.ts'));
    await writeFile(join(root, 'vite.config.ts'), 'throw new Error("must not execute")');
    await expect(entryEnvironment(root, clean(), [])).rejects.toThrow('configuration mismatch');
    await writeFile(join(root, 'vite.config.ts'), config);
    for (const name of ['.env', 'scripts/featureProjects/package.json']) {
      await writeFile(join(root, name), '{}');
      await expect(entryEnvironment(root, clean(), [])).rejects.toThrow('resolution or dotenv override');
      await rm(join(root, name));
    }
  });
  it('refuses direct TypeScript invocation and binds every local executable wrapper import', async () => {
    expect(() => execFileSync(process.execPath, [join(repo, 'node_modules/vite-node/vite-node.mjs'),
      'scripts/featureProjects/workingSet/cli.ts', '--help'], { cwd: repo, env: clean(), stdio: 'pipe' })).toThrow();
    const files = ['cli.mjs', 'entry.mjs', 'package.mjs'];
    for (const name of files) {
      const text = await readFile(join(repo, 'scripts/featureProjects/workingSet', name), 'utf8');
      for (const match of text.matchAll(/from ['"]([^'"]+)['"]/gu)) {
        expect(match[1]!.startsWith('node:') || files.some(file => match[1] === './' + file)).toBe(true);
      }
    }
    expect(await workingSetIdentity()).toMatch(/^[a-f0-9]{64}$/u);
  });
  it.skipIf(process.env.GATE_SCOPE === 'scoped')('checks current released file and metadata pins', async () => { await checkSource(); });
});
