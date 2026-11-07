import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import ts from 'typescript';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { IMPLEMENTATION_SOURCES } from './io';
import { json, sha256 } from './contract';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const exec = promisify(execFile);
/** Inspect emitted value imports, including the existing const-bound dynamic imports, without executing the CLI. */
async function runtimeSources(entry: string): Promise<string[]> {
  const seen = new Set<string>();
  async function visit(file: string): Promise<void> {
    if (seen.has(file)) return;
    seen.add(file);
    const emitted = ts.transpileModule(await readFile(join(repo, file), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true },
    }).outputText;
    const source = ts.createSourceFile(file, emitted, ts.ScriptTarget.Latest, true);
    const constants = new Map<string, string>(), imports: string[] = [];
    function declarations(node: ts.Node): void {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isStringLiteral(node.initializer)) {
        expect(constants.has(node.name.text), `ambiguous import constant in ${file}`).toBe(false);
        constants.set(node.name.text, node.initializer.text);
      }
      ts.forEachChild(node, declarations);
    }
    function scan(node: ts.Node): void {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        imports.push(node.moduleSpecifier.text);
      }
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const arg = node.arguments[0];
        const specifier = arg && (ts.isStringLiteral(arg) ? arg.text : ts.isIdentifier(arg) ? constants.get(arg.text) : undefined);
        expect(specifier, `unresolved dynamic import in ${file}`).toBeTruthy();
        imports.push(specifier!);
      }
      ts.forEachChild(node, scan);
    }
    declarations(source); scan(source);
    for (const specifier of imports) {
      if (!specifier.startsWith('.') && !specifier.startsWith('@/')) continue;
      const base = specifier.startsWith('@/') ? `src/${specifier.slice(2)}` : join(dirname(file), specifier);
      const target = ['', '.ts', '.mjs', '.tsx'].map(ext => base + ext).find(path => existsSync(join(repo, path)));
      expect(target, `${file} -> ${specifier}`).toBeTruthy();
      await visit(target!);
    }
  }
  await visit(entry); return [...seen].sort();
}

it('binds exactly the live feature source closure, including dynamic text/CSV and completion dependencies', async () => {
  expect([...IMPLEMENTATION_SOURCES].sort()).toEqual(await runtimeSources('scripts/productFeatures/cli.ts'));
});

const font = process.env.PRODUCT_FEATURES_FONT;
const changedSources = ['scripts/campaignEditions/core/io.ts', 'scripts/campaignEditions/core/producerRuntime.ts',
  'scripts/campaignEditions/core/renderIdentity.ts', 'scripts/dataMerge/render.mjs', 'scripts/dataMerge/shaping.mjs',
  'scripts/graphicsPack/jpegAdmission.ts'];
describe.skipIf(!font)('external source checkout fences without campaign loader authority', () => {
  let root: string, checkout: string, work: string;
  async function run(mode: string, ...args: string[]) {
    return exec(process.execPath, [join(repo, 'node_modules/vite-node/vite-node.mjs'), '--config', join(checkout, 'vite.config.mjs'),
      join(checkout, 'probe.ts'), mode, ...args], { cwd: checkout, maxBuffer: 2 * 1024 ** 2 });
  }
  beforeAll(async () => {
    root = await mkdtemp(join(await realpath(tmpdir()), 'feature-producer-'));
    checkout = join(root, 'checkout'); work = join(root, 'work');
    for (const file of ['package-lock.json', ...IMPLEMENTATION_SOURCES]) {
      await mkdir(dirname(join(checkout, file)), { recursive: true }); await copyFile(join(repo, file), join(checkout, file));
    }
    await symlink(join(repo, 'node_modules'), join(checkout, 'node_modules'), 'dir');
    await writeFile(join(checkout, 'package.json'), json({ type: 'module' }));
    await writeFile(join(checkout, 'vite.config.mjs'), "export default {resolve:{alias:{'@':new URL('./src',import.meta.url).pathname}}};\n");
    await writeFile(join(checkout, 'probe.ts'), `
import { appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { prepare, verify } from './scripts/productFeatures/workflow';
import { implementation } from './scripts/productFeatures/io';
const [mode, job, out, dependency] = process.argv.slice(2);
const absent = () => { if (Reflect.has(globalThis, Symbol.for('campaign-editions.fixed-loader.v1'))) throw Error('unexpected campaign authority'); };
absent();
if (mode === 'identity') console.log(await implementation());
else if (mode === 'verify') await verify(out);
else {
  let changed = false;
  await prepare(job, out, { partial: false, checkStop: () => {
    absent();
    if (dependency && !changed && existsSync(out)) {
      changed = true; appendFileSync(join(process.cwd(), dependency), '\\n// external dependency mutation fixture\\n');
    }
  } });
}
absent();
`);
    await mkdir(join(root, 'photos'));
    const png = new PNG({ width: 1600, height: 1600 });
    for (let p = 0; p < png.data.length; p += 4) {
      png.data[p] = (p / 4) % 251; png.data[p + 1] = Math.floor(p / 6400) % 251; png.data[p + 2] = 64; png.data[p + 3] = 255;
    }
    const photo = PNG.sync.write(png), fontBytes = await readFile(font!);
    await writeFile(join(root, 'photos/photo.png'), photo); await writeFile(join(root, 'font.ttf'), fontBytes);
    await writeFile(join(root, 'job.json'), json({ version: 1, photoRoot: join(root, 'photos'),
      font: { path: join(root, 'font.ttf'), sha256: sha256(fontBytes), licensed: true, license: 'local test fixture' },
      designer: { name: 'Synthetic dependency fixture', attestation: 'literal-visible-features-only', approved: true }, typography: 'editorial-v1',
      rows: [{ id: 'A', photo: 'photo.png', sha256: sha256(photo), title: 'Test object', approved: true, features: [
        { label: 'Upper detail', verified: true, anchor: { x: 450, y: 450 }, region: { left: 350, top: 350, right: 550, bottom: 550 } },
        { label: 'Lower detail', verified: true, anchor: { x: 1100, y: 1100 }, region: { left: 1000, top: 1000, right: 1200, bottom: 1200 } },
      ] }] }));
    await run('prepare', join(root, 'job.json'), work);
    await run('verify', join(root, 'job.json'), work);
  }, 30_000);
  afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }); });

  it.each(changedSources)('rejects changed saved producer and mid-prepare bytes: %s', async file => {
    const path = join(checkout, file), original = await readFile(path);
    try {
      await writeFile(path, Buffer.concat([original, Buffer.from('\n// changed dependency fixture\n')]));
      await expect(run('verify', join(root, 'job.json'), work)).rejects.toThrow('saved input or producer binding changed');
      await writeFile(path, original);
      const out = join(root, `race-${changedSources.indexOf(file)}`);
      await expect(run('prepare', join(root, 'job.json'), out, file)).rejects.toThrow('producer changed');
      expect(existsSync(join(out, 'COMPLETE.json'))).toBe(false);
    } finally { await writeFile(path, original); }
  }, 30_000);

  it('ignores unrelated commands, tests, docs and campaign installation tooling', async () => {
    const before = (await run('identity')).stdout;
    for (const file of ['scripts/productFeatures/unrelated-command.ts', 'scripts/dataMerge/unrelated-command.mjs',
      'scripts/campaignEditions/core/installation.mjs', 'scripts/campaignEditions/core/installation-lock.json',
      'scripts/productFeatures/unrelated.test.ts', 'docs/PRODUCT_FEATURES.md']) {
      await mkdir(dirname(join(checkout, file)), { recursive: true }); await writeFile(join(checkout, file), 'unrelated fixture bytes');
    }
    expect((await run('identity')).stdout).toBe(before);
    await run('verify', join(root, 'job.json'), work);
  }, 30_000);

  it('refuses a missing dependency instead of sealing a reduced identity', async () => {
    const file = join(checkout, 'scripts/dataMerge/shaping.mjs'), original = await readFile(file);
    try { await rm(file); await expect(run('identity')).rejects.toThrow(/ENOENT/); }
    finally { await writeFile(file, original); }
  });
});
