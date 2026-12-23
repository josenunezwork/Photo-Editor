import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';
import { CAPABILITY_RUNTIME_SOURCE_FILES } from '@/lib/automation/generalImage/capability/capabilityRuntimeManifest';
import { LOCAL_METHOD_IMPLEMENTATION_FILES } from '@/lib/automation/generalImage/methodLocalCatalog';
import { ENGINE_DIGEST_SOURCES } from './catalogCards/engine';
import { CPU_SEPARATION_SOURCES } from './catalogue/identity';
import { FEATURE_ANNOTATE_EXTRA_SOURCES } from './featureAnnotate/io';
import { IMPLEMENTATION_SOURCES } from './productFeatures/io';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const IMPORT_EXTENSIONS = ['', '.ts', '.tsx', '.mjs', '.js', '.json', '/index.ts', '/index.tsx'] as const;

interface WalkResult {
  readonly files: Set<string>;
  readonly importedBy: Map<string, string>;
  readonly unresolved: string[];
}

/**
 * Walk emitted runtime value imports (static imports, re-exports, and string/const dynamic imports)
 * transitively from `entries`. Type-only imports are erased by TypeScript transpilation.
 */
function walkRuntimeImportGraph(
  entries: readonly string[],
  options: { readonly root?: string; readonly stopAt?: ReadonlySet<string> } = {},
): WalkResult {
  const root = options.root ?? REPO_ROOT;
  const stopAt = options.stopAt ?? new Set<string>();
  const files = new Set<string>();
  const importedBy = new Map<string, string>();
  const unresolved: string[] = [];

  function resolveSpecifier(fromFile: string, rawSpecifier: string): string | null {
    const clean = rawSpecifier.split('?')[0] ?? rawSpecifier;
    if (!clean.startsWith('.') && !clean.startsWith('@/')) return null;
    const base = clean.startsWith('@/')
      ? `src/${clean.slice(2)}`
      : posix.normalize(posix.join(posix.dirname(fromFile), clean));
    for (const ext of IMPORT_EXTENSIONS) {
      const candidate = base + ext;
      const absolute = resolve(root, candidate);
      if (existsSync(absolute) && statSync(absolute).isFile()) return candidate;
    }
    return null;
  }

  function visit(file: string): void {
    if (files.has(file)) return;
    files.add(file);
    if (stopAt.has(file)) return;
    const absolute = resolve(root, file);
    if (!existsSync(absolute) || !/\.[cm]?[jt]sx?$/u.test(file)) return;
    const raw = readFileSync(absolute, 'utf8');
    const emitted = /\.[cm]?tsx?$/u.test(file)
      ? ts.transpileModule(raw, {
        compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.Preserve },
      }).outputText
      : raw;
    const sourceFile = ts.createSourceFile(file, emitted, ts.ScriptTarget.Latest, true);
    const stringConstants = new Map<string, string>();
    const specifiers: string[] = [];

    function collectConstants(node: ts.Node): void {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isStringLiteral(node.initializer)) {
        stringConstants.set(node.name.text, node.initializer.text);
      }
      ts.forEachChild(node, collectConstants);
    }

    function collectImports(node: ts.Node): void {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
        && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        specifiers.push(node.moduleSpecifier.text);
      }
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const arg = node.arguments[0];
        const specifier = arg && (
          ts.isStringLiteral(arg) ? arg.text
            : ts.isIdentifier(arg) ? stringConstants.get(arg.text)
              : undefined
        );
        if (specifier) specifiers.push(specifier);
        else unresolved.push(`${file}: dynamic import ${node.getText(sourceFile)}`);
      }
      ts.forEachChild(node, collectImports);
    }

    collectConstants(sourceFile);
    collectImports(sourceFile);

    for (const specifier of specifiers) {
      const clean = specifier.split('?')[0] ?? specifier;
      if (!clean.startsWith('.') && !clean.startsWith('@/')) continue;
      const target = resolveSpecifier(file, specifier);
      if (!target) {
        unresolved.push(`${file} -> ${specifier}`);
        continue;
      }
      if (!importedBy.has(target)) importedBy.set(target, file);
      visit(target);
    }
  }

  for (const entry of entries) visit(entry);
  return { files, importedBy, unresolved };
}

function assertClosureCoversGraph(
  listName: string,
  entries: readonly string[],
  listedFiles: Iterable<string>,
  options: { readonly ignore?: ReadonlySet<string>; readonly stopAt?: ReadonlySet<string> } = {},
): void {
  const listed = new Set(listedFiles);
  const ignore = options.ignore ?? new Set<string>();
  const { files, importedBy, unresolved } = walkRuntimeImportGraph(entries, { stopAt: options.stopAt });
  expect(unresolved, `${listName} has unresolved local imports`).toEqual([]);
  const missing = [...files]
    .filter(file => !listed.has(file) && !ignore.has(file))
    .sort()
    .map(file => `${file} (imported by ${importedBy.get(file) ?? 'entry'})`);
  expect(missing, `${listName} is missing runtime imports reachable from ${entries.join(', ')}`).toEqual([]);
}

function readRetailTicketsSourceFiles(): string[] {
  const text = readFileSync(resolve(REPO_ROOT, 'scripts/retailTickets/cli.mjs'), 'utf8');
  const localMatch = /const local = \[([^\]]+)\]\.map\(x => `scripts\/retailTickets\/\$\{x\}`\);/u.exec(text);
  const returnMatch = /return \[\.\.\.local, ([^\]]+)\];/u.exec(text);
  if (!localMatch || !returnMatch) throw new Error('Could not parse scripts/retailTickets/cli.mjs sourceFiles()');
  const local = [...localMatch[1]!.matchAll(/'([^']+)'/gu)].map(match => `scripts/retailTickets/${match[1]!}`);
  const extra = [...returnMatch[1]!.matchAll(/'([^']+)'/gu)].map(match => match[1]!);
  return [...local, ...extra];
}

const temporaryRoots: string[] = [];
afterEach(() => {
  for (const dir of temporaryRoots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('hand-kept source-closure lists cover their real import graphs', () => {
  it('detects missing static, re-exported, and const-bound dynamic imports while ignoring type-only imports', () => {
    const root = mkdtempSync(resolve(tmpdir(), 'source-closure-'));
    temporaryRoots.push(root);
    mkdirSync(resolve(root, 'src'), { recursive: true });
    writeFileSync(resolve(root, 'src/entry.ts'), [
      "import type { OnlyType } from './types';",
      "import { a } from './a';",
      "const dyn = './dynamic';",
      'export const load = () => import(dyn);',
      'export type T = OnlyType;',
      'export const value = a;',
    ].join('\n'));
    writeFileSync(resolve(root, 'src/types.ts'), 'export interface OnlyType { ok: boolean }');
    writeFileSync(resolve(root, 'src/a.ts'), "export { b as a } from '@/b';");
    writeFileSync(resolve(root, 'src/b.ts'), 'export const b = 1;');
    writeFileSync(resolve(root, 'src/dynamic.ts'), 'export const d = 2;');

    const walked = walkRuntimeImportGraph(['src/entry.ts'], { root });
    expect([...walked.files].sort()).toEqual(['src/a.ts', 'src/b.ts', 'src/dynamic.ts', 'src/entry.ts']);
    expect(walked.files.has('src/types.ts')).toBe(false);
    expect(walked.importedBy.get('src/b.ts')).toBe('src/a.ts');
  });

  it('scripts/productFeatures/io.ts IMPLEMENTATION_SOURCES covers scripts/productFeatures/cli.ts', () => {
    assertClosureCoversGraph('IMPLEMENTATION_SOURCES', ['scripts/productFeatures/cli.ts'], IMPLEMENTATION_SOURCES);
  });

  it('scripts/campaignEditions/core/installation.mjs SOURCE_FILES covers run.mjs and cli.ts', async () => {
    const installationPath = './campaignEditions/core/installation.mjs';
    const manifest = await import(installationPath) as {
      SOURCE_DIRECTORIES: string[];
      SOURCE_FILES: string[];
    };
    const listed = new Set(manifest.SOURCE_FILES);
    for (const directory of manifest.SOURCE_DIRECTORIES) {
      for (const name of readdirSync(resolve(REPO_ROOT, directory))) {
        if (/\.(?:ts|mjs)$/u.test(name) && !/\.(?:test|test-support)\./u.test(name)) {
          listed.add(`${directory}/${name}`);
        }
      }
    }
    assertClosureCoversGraph(
      'campaignEditions SOURCE_FILES + SOURCE_DIRECTORIES',
      ['scripts/campaignEditions/run.mjs', 'scripts/campaignEditions/cli.ts'],
      listed,
    );
  });

  it('src/lib/automation/generalImage/methodLocalCatalog.ts LOCAL_METHOD_IMPLEMENTATION_FILES covers core local-method algorithms', () => {
    // methodLocalCatalog.ts holds the digest itself and cannot hash its own bytes.
    const selfFile = new Set(['src/lib/automation/generalImage/methodLocalCatalog.ts']);
    // Wording decides no pixel, matte or hold, so a change to it must not stale a saved Look.
    const copy = ['src/lib/automation/agent/creativePartner/setFramingCopy.ts', 'src/lib/shell/copyFormat.ts'];
    assertClosureCoversGraph(
      'LOCAL_METHOD_IMPLEMENTATION_FILES',
      [
        'src/lib/automation/generalImage/methodLocalPixels.ts',
        'src/lib/automation/generalImage/methodLocalFraming.ts',
        'src/lib/automation/generalImage/methodLocalOperations.ts',
        'src/lib/marketplace/plainBackgroundCutout.ts',
        'src/lib/marketplace/contrastSubjectCutout.ts',
        'src/lib/marketplace/busySceneCutout.ts',
        'src/lib/marketplace/toneMatch.ts',
        'src/lib/marketplace/layout.ts',
        'src/lib/marketplace/brandMarks.ts',
        'src/lib/marketplace/qualification.ts',
        'src/lib/marketplace/color.ts',
        'src/lib/marketplace/resample.ts',
      ],
      LOCAL_METHOD_IMPLEMENTATION_FILES,
      { ignore: new Set([...selfFile, ...copy]), stopAt: selfFile },
    );
  });

  it('scripts/catalogCards/engine.ts ENGINE_DIGEST_SOURCES covers scripts/catalogCards/cli.ts', () => {
    assertClosureCoversGraph('ENGINE_DIGEST_SOURCES', ['scripts/catalogCards/cli.ts'], ENGINE_DIGEST_SOURCES);
  });

  it('scripts/catalogue/identity.ts CPU_SEPARATION_SOURCES covers deterministic CPU decode and separation', () => {
    assertClosureCoversGraph(
      'CPU_SEPARATION_SOURCES',
      [
        'scripts/marketplaceBatch/decode.ts',
        'scripts/marketplaceBatch/iccConvert.ts',
        'src/lib/marketplace/productSeparation.ts',
      ],
      CPU_SEPARATION_SOURCES,
    );
  });

  it('scripts/featureAnnotate/io.ts covers scripts/featureAnnotate/cli.ts', () => {
    const localFiles = readdirSync(resolve(REPO_ROOT, 'scripts/featureAnnotate'))
      .filter(name => /\.ts$/u.test(name) && !/\.test\./u.test(name))
      .map(name => `scripts/featureAnnotate/${name}`);
    assertClosureCoversGraph(
      'featureAnnotate implementation()',
      ['scripts/featureAnnotate/cli.ts'],
      [...localFiles, ...FEATURE_ANNOTATE_EXTRA_SOURCES, ...IMPLEMENTATION_SOURCES],
    );
  });

  it('scripts/retailTickets/cli.mjs sourceFiles() covers scripts/retailTickets/cli.mjs', () => {
    assertClosureCoversGraph(
      'retailTickets sourceFiles()',
      ['scripts/retailTickets/cli.mjs'],
      readRetailTicketsSourceFiles(),
    );
  });

  it('CAPABILITY_RUNTIME_SOURCE_FILES covers the capability compiler, stdlib, worker, and sandboxes', () => {
    // capabilityProtocol.ts references capabilityProof.ts which imports capabilityRuntimeManifest.ts (self-hash boundary).
    const protocolBoundary = new Set(['src/lib/automation/generalImage/capability/capabilityProtocol.ts']);
    assertClosureCoversGraph(
      'CAPABILITY_RUNTIME_SOURCE_FILES',
      [
        'src/lib/automation/generalImage/capability/capabilityCompiler.ts',
        'src/lib/automation/generalImage/capability/capabilityStd.ts',
        'src/lib/automation/generalImage/capability/capabilityWorkerSource.ts',
        'src/lib/automation/generalImage/capability/capabilityBrowserSandbox.ts',
        'scripts/catalogue/capabilityNodeSandbox.ts',
      ],
      CAPABILITY_RUNTIME_SOURCE_FILES,
      { stopAt: protocolBoundary },
    );
  });
});
