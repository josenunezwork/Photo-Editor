import { createRequire } from 'node:module';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, resolve, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const root = process.cwd();
const manifestPath = './installation.mjs';
interface Manifest { SOURCE_DIRECTORIES: string[]; SOURCE_FILES: string[]; PACKAGES: string[] }

describe('closed campaign producer manifest', () => {
  it('fixes the transform environment, including the Vite string-only tsconfig discovery bypass', async () => {
    const loader = await readFile(resolve(root, 'scripts/campaignEditions/run.mjs'), 'utf8');
    expect(loader).toContain('configFile: false, envFile: false');
    expect(loader).toContain('tsconfigRaw: JSON.stringify(');
    expect(loader).toContain('process.env = {');
    expect(loader).not.toContain('loadEnv(');
  });
  // The closed producer manifest (installation.mjs PACKAGES) names the darwin-arm64 esbuild binary by design, as
  // installation.process.test.ts does; other platforms do not install that package.
  it.skipIf(process.platform !== 'darwin' || process.arch !== 'arm64')('covers every runtime import, including fixed dynamic imports and installed transitive dependencies', async () => {
    const manifest = await import(manifestPath) as Manifest;
    const files = new Set(manifest.SOURCE_FILES);
    for (const directory of manifest.SOURCE_DIRECTORIES) for (const name of await readdir(resolve(root, directory))) {
      if (/\.(ts|mjs)$/u.test(name) && !/\.(test|test-support)\./u.test(name)) files.add(`${directory}/${name}`);
    }
    const visited = new Set<string>();
    async function visit(file: string): Promise<void> {
      if (visited.has(file)) return; visited.add(file);
      expect(files.has(file), `unbound source: ${file}`).toBe(true);
      const source = ts.createSourceFile(file, await readFile(resolve(root, file), 'utf8'), ts.ScriptTarget.Latest, true);
      const constants = new Map<string, string>();
      const imports: string[] = [];
      function collect(node: ts.Node): void {
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isStringLiteral(node.initializer)) constants.set(node.name.text, node.initializer.text);
        ts.forEachChild(node, collect);
      }
      collect(source);
      function scan(node: ts.Node): void {
        if ((ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) || (ts.isExportDeclaration(node) && !node.isTypeOnly)) {
          if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) imports.push(node.moduleSpecifier.text);
        }
        if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
          const arg = node.arguments[0]!;
          const name = ts.isStringLiteral(arg) ? arg.text : ts.isIdentifier(arg) ? constants.get(arg.text) : undefined;
          expect(name, `unresolved dynamic import: ${file}: ${node.getText(source)}`).toBeTruthy(); if (name) imports.push(name);
        }
        ts.forEachChild(node, scan);
      }
      scan(source);
      for (const name of imports) {
        if (name.startsWith('node:')) continue;
        if (!name.startsWith('.') && !name.startsWith('@/')) {
          const pkg = name.startsWith('@') ? name.split('/').slice(0, 2).join('/') : name.split('/')[0]!;
          expect(manifest.PACKAGES, `unbound package: ${name}`).toContain(pkg); continue;
        }
        const base = name.startsWith('@/') ? resolve(root, 'src', name.slice(2)) : resolve(root, dirname(file), name);
        const target = [base, base + '.ts', base + '.mjs', base + '/index.ts'].map(p => relative(root, p)).find(p => files.has(p));
        expect(target, `unbound import: ${file} -> ${name}`).toBeTruthy(); if (target) await visit(target);
      }
    }
    await visit('scripts/campaignEditions/run.mjs'); await visit('scripts/campaignEditions/cli.ts');
    expect(visited.has('scripts/dataMerge/render.mjs')).toBe(true);
    expect(visited.has('src/lib/image/pngDecoder.ts')).toBe(true);
    for (const pkg of manifest.PACKAGES) {
      const value = JSON.parse(await readFile(resolve(root, 'node_modules', pkg, 'package.json'), 'utf8')) as { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> };
      for (const name of Object.keys(value.dependencies ?? {})) {
        const req = createRequire(resolve(root, 'node_modules', pkg, 'package.json'));
        const resolved = req.resolve(name.startsWith('@types/') ? name + '/package.json' : name);
        expect(manifest.PACKAGES.some(p => resolved.startsWith(resolve(root, 'node_modules', p) + '/')), `${pkg} unbound dependency ${name}: ${resolved}`).toBe(true);
      }
      for (const name of Object.keys(value.optionalDependencies ?? {})) {
        try { await readFile(resolve(root, 'node_modules', name, 'package.json')); } catch { continue; }
        expect(manifest.PACKAGES, `${pkg} installed optional ${name}`).toContain(name);
      }
    }
  });
});
