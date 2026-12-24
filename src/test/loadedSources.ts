import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import ts from 'typescript';

/**
 * Every source file a worker loads with it, each with the file that imports it. Type-only imports are left out, as the build
 * drops them; so are `import()` calls, which cost nothing here unless the worker uses the function that makes them.
 */
export function loadedWith(entry: string): Map<string, string> {
  const from = new Map([[entry, '']]);
  for (const file of from.keys()) {
    const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
    });
    for (const statement of ts.createSourceFile(file, outputText, ts.ScriptTarget.ESNext).statements) {
      if (!(ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement))) continue;
      if (!statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
      const fileName = statement.moduleSpecifier.text;
      const base = fileName.startsWith('@/') ? resolve('src', fileName.slice(2)) : fileName.startsWith('.') ? resolve(dirname(file), fileName) : null;
      const target = base && [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, base].find(path => /\.tsx?$/u.test(path) && existsSync(path));
      if (target && !from.has(target)) from.set(target, file);
    }
  }
  return from;
}

/** Saved Look parsing, adjustment tables and engine programs: no photo-checking worker runs them. */
const LOOK_AND_ENGINE_SOURCES = [
  'engine/ops/registry.ts',
  'engine/ops/presets.ts',
  'lib/automation/agent/creativePartner/treatmentMapping.ts',
  'lib/automation/generalImage/layerProgramContract.ts',
  'lib/automation/generalImage/methodLocalRunner.ts',
  'lib/automation/generalImage/methodProtocol.ts',
  'lib/automation/generalImage/methodRecipeProtocol.ts',
  'lib/automation/generalImage/methodSampleProof.ts',
  'lib/automation/generalImage/operationRegistry.ts',
  'lib/automation/recipe/recipeValidation.ts',
];

/** The import chain to each Look or engine source among the files `loadedWith` found; empty when none is loaded. */
export function lookAndEngineChains(from: ReadonlyMap<string, string>): string[] {
  const chain = (file: string): string => {
    const importer = from.get(file);
    return (importer ? `${chain(importer)} > ` : '') + relative(resolve('src'), file);
  };
  return LOOK_AND_ENGINE_SOURCES.map(name => resolve('src', name)).filter(file => from.has(file)).map(chain);
}
