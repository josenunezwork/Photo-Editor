// A photo worker built with the page shares its chunks. A module the worker imports, now or on first use, that lands
// in a UI chunk makes the worker evaluate that UI, and the feature dies there while types and unit tests stay green.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { manualChunkForPinnedSource } from '../vite.config';
import { SHARED_CODEC_WORKER_SOURCES } from './shared-codec-workers';
import { FORBIDDEN_WORKER_CLOSURE_CHUNK_STEMS } from './worker-closure-guard';

const ROOT = resolve(import.meta.dirname, '..');
const UI_CHUNKS = new Set(FORBIDDEN_WORKER_CLOSURE_CHUNK_STEMS.map(stem => posix.basename(stem)));

function resolveSource(from: string, specifier: string): string | null {
  const clean = specifier.split('?')[0]!;
  if (!clean.startsWith('.') && !clean.startsWith('@/')) return null;
  const base = clean.startsWith('@/') ? `src/${clean.slice(2)}` : posix.join(posix.dirname(from), clean);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
    if (/\.tsx?$/u.test(candidate) && existsSync(resolve(ROOT, candidate)) && statSync(resolve(ROOT, candidate)).isFile()) return candidate;
  }
  return null;
}

/**
 * Imports the walk does not follow, `importer -> module`. An entry is a known exception, never a way to add one: pin
 * the module to a worker chunk instead (`agent-set-pixels`, `segmentation-worker-math`, `worker-codec-core`).
 */
const KNOWN_EXCEPTIONS: Readonly<Record<string, string>> = {
  // Open defect: in the engine build the recolour request fails in the worker on this import.
  'src/ui/canvas/agent/partner/askPreparationWorkerProtocol.ts -> src/lib/automation/agent/creativePartner/regions/subjectRecolor.ts': 'loads agent-run',
  // Open defect on main (b7c249ea05): set crop/straighten geometry measurement in the worker reaches agent-run/agent-leaf.
  'src/ui/canvas/agent/partner/askSetWorkerOps.ts -> src/lib/automation/agent/creativePartner/geometryAndNoise.ts': 'loads agent-run',
  // Loads, but brings agent-run with it.
  'src/lib/automation/agent/creativePartner/markRemovalPatch.ts -> src/lib/automation/agent/creativePartner/markRemovalRequest.ts': 'loads agent-leaf',
  // Rollup drops these two from the set worker's chunk; the worker calls nothing that needs them.
  'src/lib/automation/generalImage/methodRecipeProtocol.ts -> src/lib/automation/core/planningGoalSafety.ts': 'not emitted',
  'src/lib/automation/generalImage/methodRecipeProtocol.ts -> src/lib/automation/recipe/recipeValidation.ts': 'not emitted',
  // Layered project files are read with the editor's own document code.
  'src/lib/library/projectThumbnailRender.ts -> src/lib/project/gimpshop.ts': 'loads editor-core',
  'src/lib/library/projectThumbnailRender.ts -> src/lib/project/openRaster.ts': 'loads editor-core',
  'src/lib/library/projectThumbnailRender.ts -> src/lib/project/photoshopLoader.ts': 'loads editor-core',
};

const importsByFile = new Map<string, string[]>();
/** Value imports only: transpiling drops the type-only ones. Static, re-exported and literal `import()` targets. */
function valueImports(file: string): string[] {
  const known = importsByFile.get(file);
  if (known) return known;
  const emitted = ts.transpileModule(readFileSync(resolve(ROOT, file), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.Preserve },
  }).outputText;
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    const target = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier
      : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword ? node.arguments[0] : undefined;
    const next = target && ts.isStringLiteralLike(target) ? resolveSource(file, target.text) : null;
    if (next) found.push(next);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, emitted, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  importsByFile.set(file, found);
  return found;
}

/** Each module the worker reaches, with the module that first imported it. */
function reachedFrom(entry: string): Map<string, string> {
  const importer = new Map([[entry, '']]);
  for (const file of importer.keys()) for (const next of valueImports(file)) if (!importer.has(next) && !(`${file} -> ${next}` in KNOWN_EXCEPTIONS)) importer.set(next, file);
  return importer;
}

describe('photo workers never load a UI chunk', () => {
  it.each(SHARED_CODEC_WORKER_SOURCES)('%s', entry => {
    const reached = reachedFrom(entry);
    expect(reached.size).toBeGreaterThan(1);
    const inUi = (['standalone', 'agentic', 'hosted'] as const).flatMap(mode => [...reached].flatMap(([file, from]) => {
      const chunk = manualChunkForPinnedSource(`/repo/${file}`, mode);
      return chunk !== undefined && UI_CHUNKS.has(chunk) ? [`${mode}: ${file} is in ${chunk} (imported by ${from}); pin it to a worker chunk in vite.config.ts`] : [];
    }));
    expect(inUi).toEqual([]);
  });

  it('names only exceptions that still exist', () => {
    for (const edge of Object.keys(KNOWN_EXCEPTIONS)) {
      const [importer, module] = edge.split(' -> ') as [string, string];
      expect(valueImports(importer), edge).toContain(module);
    }
  });

  it('follows an import() made on first use', () => {
    expect(reachedFrom('src/ui/canvas/agent/partner/askPreparation.worker.ts').get('src/lib/marketplace/toneMatch.ts')).toBeDefined();
  });
});
