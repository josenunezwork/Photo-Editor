import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { failedHeavyFiles, heavyWorkers, onlyReportTimeouts, relatedHeavyTests } from '../test-heavy.mjs';
import { pythonImports, referencedFiles, relatedScriptTests } from './relatedTests.mjs';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixtureGraph(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'related-tests-'));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(resolve(root, path, '..'), { recursive: true });
    writeFileSync(resolve(root, path), text);
  }
  return root;
}

describe('type-only edges', () => {
  it('drops `import type` and `export type ... from`, keeps value and mixed imports', () => {
    const source = [
      "import type { Shape } from './shape';",
      "import type Default from './defaultType';",
      "import type * as All from './allTypes';",
      "export type { Row } from './row';",
      "export type * from './starTypes';",
      'import type {\n  Multi,\n  Line,\n} from \'./multiLine\';',
      "import { type Mixed, value } from './mixed';",
      "import { run } from './run';",
      "export { helper } from './helper';",
      "import type from './namedType';",
    ].join('\n');
    const found = referencedFiles('scripts/catalogue/a.ts', source, '/repo');
    for (const dropped of ['shape', 'defaultType', 'allTypes', 'row', 'starTypes', 'multiLine']) {
      expect(found.has(`scripts/catalogue/${dropped}.ts`), dropped).toBe(false);
    }
    for (const kept of ['mixed', 'run', 'helper', 'namedType']) expect(found.has(`scripts/catalogue/${kept}.ts`), kept).toBe(true);
  });

  it('does not select a test that reaches a changed file only through a type import', () => {
    const root = fixtureGraph({
      'scripts/catalogue/heavy.ts': "import './deep';\nexport interface Heavy { a: number }\nexport const run = () => 1;",
      'scripts/catalogue/deep.ts': 'export {};',
      'scripts/catalogue/typeUser.test.ts': "import type { Heavy } from './heavy';\nimport './light';",
      'scripts/catalogue/light.ts': 'export {};',
      'scripts/catalogue/valueUser.test.ts': "import { run } from './heavy';",
    });
    const tests = ['scripts/catalogue/typeUser.test.ts', 'scripts/catalogue/valueUser.test.ts'];
    const result = relatedScriptTests({ tests, changed: ['scripts/catalogue/deep.ts'], root });
    expect(result.selected).toEqual(['scripts/catalogue/valueUser.test.ts']);
    expect(result.reasons.get('scripts/catalogue/valueUser.test.ts')).toBe('references scripts/catalogue/deep.ts');
  });
});

it('runs a heavy test for the files it names and what those import, and no further', () => {
  const root = fixtureGraph({
    'scripts/catalogue/run.heavy.test.ts': "import { run } from './run';\nconst helper = 'scripts/catalogue/mask.py';",
    'scripts/catalogue/run.ts': "import './step';",
    'scripts/catalogue/step.ts': "import './deep';",
    'scripts/catalogue/deep.ts': 'export {};',
    'scripts/catalogue/mask.py': 'import cohort',
    'scripts/catalogue/cohort.py': '',
  });
  const test = 'scripts/catalogue/run.heavy.test.ts';
  const picks = (file: string) => relatedHeavyTests({ tests: [test], changed: [file], root }).length === 1;
  for (const file of [test, 'scripts/catalogue/run.ts', 'scripts/catalogue/step.ts', 'scripts/catalogue/mask.py', 'scripts/catalogue/cohort.py']) expect(picks(file), file).toBe(true);
  for (const file of ['scripts/catalogue/deep.ts', 'docs/example.md']) expect(picks(file), file).toBe(false);
});

it('forgives a heavy run only when nothing but the report timeout went wrong', () => {
  const run = (files: string, ...errors: string[]) => [`Vitest caught ${errors.length} unhandled errors during the test run.`,
    ...errors.map(error => `Error: ${error}`), ` Test Files  ${files}`].join('\n');
  const timeout = '[vitest-worker]: Timeout calling "onTaskUpdate"';
  expect(onlyReportTimeouts(run('3 passed (3)', timeout, timeout))).toBe(true);
  expect(onlyReportTimeouts(run('3 passed (3)', timeout, 'self is not defined'))).toBe(false);
  expect(onlyReportTimeouts(run('1 failed | 2 passed (3)', timeout))).toBe(false);
  expect(onlyReportTimeouts(run('2 passed | 1 skipped (3)', timeout))).toBe(true);
  expect(onlyReportTimeouts(run('2 passed (3)', timeout)), 'a file never reported').toBe(false);
  expect(onlyReportTimeouts('killed')).toBe(false);
});

it('runs four heavy tests at a time only where cores and memory allow', () => {
  const gigabytes = 1024 ** 3;
  expect([heavyWorkers(30, 96 * gigabytes), heavyWorkers(30, 48 * gigabytes), heavyWorkers(12, 96 * gigabytes)]).toEqual([4, 2, 2]);
});

it('blames the heavy files that failed or never reported', () => {
  const report = JSON.stringify({ testResults: [{ name: '/repo/a.heavy.test.ts', status: 'passed' }, { name: '/repo/b.heavy.test.ts', status: 'failed' }] });
  const files = ['a.heavy.test.ts', 'b.heavy.test.ts', 'c.heavy.test.ts'];
  expect(failedHeavyFiles(files, report, '/repo')).toEqual(['b.heavy.test.ts', 'c.heavy.test.ts']);
  expect(failedHeavyFiles(files, '', '/repo')).toEqual(files);
});

describe('Python imports', () => {
  it('resolves plain, aliased, dotted, from- and relative imports beside the file', () => {
    const source = [
      'import json, numpy as np',
      'import pkg.sub',
      'from cohortMask import accept_raster, mask_at',
      'from cohortTextModel import (',
      '    MIN_INK,',
      ')',
      'from . import sibling',
      'from .. import parentMod',
      'from pkg import leaf',
      '# import commented',
    ].join('\n');
    const found = pythonImports('scripts/catalogue/tests.py', source, '/repo');
    for (const path of ['json', 'numpy', 'pkg/sub', 'cohortMask', 'cohortTextModel', 'sibling', 'pkg', 'pkg/leaf']) {
      expect(found, path).toContain(`scripts/catalogue/${path}.py`);
    }
    expect(found).toContain('scripts/catalogue/pkg/__init__.py');
    expect(found).toContain('scripts/parentMod.py');
    expect(found).not.toContain('scripts/catalogue/commented.py');
    expect(found).not.toContain('scripts/catalogue/np.py');
  });

  it('follows a changed module through the Python files that import it to the test that names them', () => {
    const root = fixtureGraph({
      'scripts/catalogue/cohortMask.py': 'from cohortTextModel import MIN_INK\n',
      'scripts/catalogue/cohortTextModel.py': 'import numpy as np\nMIN_INK = 1\n',
      'scripts/catalogue/cohortTextTests.py': 'import unittest\nfrom cohortMask import mask_at\n',
      'scripts/catalogue/cohortText.unit.test.ts': "const pythonTests = 'scripts/catalogue/cohortTextTests.py';",
      'scripts/catalogue/unrelated.test.ts': "import './other';",
      'scripts/catalogue/other.ts': 'export {};',
      'scripts/catalogue/orphan.py': 'import json\n',
    });
    const tests = ['scripts/catalogue/cohortText.unit.test.ts', 'scripts/catalogue/unrelated.test.ts'];
    const viaImport = relatedScriptTests({ tests, changed: ['scripts/catalogue/cohortTextModel.py'], root });
    expect(viaImport.selected).toEqual(['scripts/catalogue/cohortText.unit.test.ts']);
    expect(viaImport.reasons.get('scripts/catalogue/cohortText.unit.test.ts')).toBe('references scripts/catalogue/cohortTextModel.py');
    const orphan = relatedScriptTests({ tests, changed: ['scripts/catalogue/orphan.py'], root });
    expect(orphan.selected).toEqual([...tests].sort());
    expect(orphan.reasons.get('scripts/catalogue/unrelated.test.ts')).toContain('its folder runs');
  });

  it('keeps a program a source starts by a joined path in the graph, but not a name table', () => {
    const root = fixtureGraph({
      'scripts/engine-eval/runner.ts': "const worker = join(here, 'truthWorker.py');\nconst names = ['tabled.py'];",
      'scripts/engine-eval/truthWorker.py': 'from truthModel import fit\n',
      'scripts/engine-eval/truthModel.py': 'def fit():\n    return 1\n',
      'scripts/engine-eval/tabled.py': 'import truthModel\n',
      'scripts/engine-eval/runner.test.ts': "import './runner';",
      'scripts/engine-eval/other.test.ts': 'export {};',
    });
    expect(referencedFiles('scripts/engine-eval/runner.ts', "join(here, 'truthWorker.py'); ['tabled.py']", root))
      .toEqual(new Set(['scripts/engine-eval/truthWorker.py']));
    const tests = ['scripts/engine-eval/other.test.ts', 'scripts/engine-eval/runner.test.ts'];
    const result = relatedScriptTests({ tests, changed: ['scripts/engine-eval/truthModel.py'], root });
    expect(result.selected).toEqual(['scripts/engine-eval/runner.test.ts']);
  });

  it('follows the file literals a Python test loads (runpy) to the module it names', () => {
    const root = fixtureGraph({
      'scripts/generalImageWorker/colorMath.py': 'def f():\n    return 1\n',
      'scripts/generalImageWorker/colorMath_test.py': 'import runpy\nCOLOR = runpy.run_path(str(HERE / "colorMath.py"))\n',
      'scripts/generalImageWorker/py.unit.test.ts': "const file = 'scripts/generalImageWorker/colorMath_test.py';",
      'scripts/generalImageWorker/other.test.ts': 'export {};',
    });
    const tests = ['scripts/generalImageWorker/other.test.ts', 'scripts/generalImageWorker/py.unit.test.ts'];
    expect(relatedScriptTests({ tests, changed: ['scripts/generalImageWorker/colorMath.py'], root }).selected)
      .toEqual(['scripts/generalImageWorker/py.unit.test.ts']);
  });
});
