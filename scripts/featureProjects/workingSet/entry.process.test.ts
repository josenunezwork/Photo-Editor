import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { repo, checkSource, workingSetIdentity } from './source';
import { entryEnvironment as entryEnvironmentHere } from './entry.mjs';

const clean = () => ({ HOME: process.env.HOME, PATH: process.env.PATH });
const qualified = (JSON.parse(readFileSync(join(repo, 'scripts/featureProjects/workingSet/entry-runtime.json'), 'utf8')) as { node: string }).node;

/** This process when it is the pinned Node or on CI (where a wrong version must fail), else an installed copy of it. */
function findQualifiedNode(): string | null {
  if (process.version === qualified || process.env.CI) return process.execPath;
  const version = qualified.slice(1), npx = join(homedir(), '.npm/_npx');
  let cached: string[] = [];
  try { cached = readdirSync(npx).map(name => join(npx, name, 'node_modules/node/bin/node')); } catch { /* no npx cache */ }
  const candidates = [join(homedir(), '.nvm/versions/node', qualified, 'bin/node'), `/opt/homebrew/Cellar/node@24/${version}/bin/node`, ...cached];
  return candidates.find(path => {
    try { return execFileSync(path, ['-v'], { encoding: 'utf8', stdio: 'pipe' }).trim() === qualified; } catch { return false; }
  }) ?? null;
}
const qualifiedNode = findQualifiedNode();
if (!qualifiedNode) console.warn(`Skipping the entry admission tests: they need Node ${qualified}, this is ${process.version}, and no installed copy was found.`);
const admissionIt = it.skipIf(!qualifiedNode);

const admitScript = `const [entry, root, env, args] = process.argv.slice(1);
const { entryEnvironment } = await import(entry);
const result = await entryEnvironment(root, JSON.parse(env), JSON.parse(args)).then(value => ({ value }), error => ({ error: error.message }));
process.stdout.write(JSON.stringify(result));`;

/** The real admission check, run by the pinned Node so its version check passes for the reason it does in use. */
async function entryEnvironment(root: string, env: Record<string, string | undefined>, args: string[]): Promise<Awaited<ReturnType<typeof entryEnvironmentHere>>> {
  if (qualifiedNode === process.execPath) return entryEnvironmentHere(root, env, args);
  const result = JSON.parse(execFileSync(qualifiedNode!, ['--input-type=module', '-e', admitScript,
    pathToFileURL(join(repo, 'scripts/featureProjects/workingSet/entry.mjs')).href, root, JSON.stringify(env), JSON.stringify(args)],
  { encoding: 'utf8', env: clean(), stdio: 'pipe' }));
  if (result.error !== undefined) throw new Error(result.error);
  return result.value;
}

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
    // The admission check compares these files with the folder's own HEAD.
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, env: clean(), stdio: 'pipe' });
    git('init', '-q');
    git('add', 'package.json', 'package-lock.json', 'vite.config.ts', 'tsconfig.json', 'postcss.config.js', 'tailwind.config.js');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', 'editor');
  });
  afterAll(async () => { await rm(root, { recursive: true, force: true }); });
  admissionIt('admits an unrelated script addition but refuses version, exports, files, dependencies and lifecycle drift before launch', async () => {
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
  admissionIt('gives the same answers when editor-source.json only lists the paths outside src', async () => {
    const list = join(root, 'scripts/featureProjects/workingSet/editor-source.json'), before = await readFile(list);
    await writeFile(list, JSON.stringify({ version: 3, extraPaths: ['package.json', 'package-lock.json', 'vite.config.ts', 'tsconfig.json', 'postcss.config.js', 'tailwind.config.js'] }));
    expect((await entryEnvironment(root, clean(), [])).env.npm_package_version).toBe(JSON.parse(original.toString()).version);
    await writeFile(join(root, 'package.json'), JSON.stringify({ ...JSON.parse(original.toString()), version: '0.0.1' }));
    await expect(entryEnvironment(root, clean(), [])).rejects.toThrow('package metadata mismatch');
    await writeFile(join(root, 'package.json'), original);
    await writeFile(list, before);
  });
  admissionIt('rejects injected node/dynamic-loader options and ambient lifecycle settings without fallback', async () => {
    for (const env of [{ NODE_OPTIONS: '' }, { NODE_PATH: '/tmp' }, { DYLD_INSERT_LIBRARIES: '/tmp/x' },
      { npm_lifecycle_event: 'unrelated' }, { npm_config_script_shell: '/bin/zsh' }, { npm_config_ignore_scripts: 'true' },
      { npm_config_node_options: '--import=x' }, { FEATURE_WORKING_SET_WORKER: '1' }]) {
      await expect(entryEnvironment(root, { ...clean(), ...env }, [])).rejects.toThrow('entry-refused');
    }
    await expect(entryEnvironment(root, clean(), ['--import=x'])).rejects.toThrow('entry-refused');
  });
  admissionIt('refuses a changed config or nearer resolution scope before invoking the worker', async () => {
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
    const files = ['cli.mjs', 'editorSource.mjs', 'entry.mjs', 'package.mjs'];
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
