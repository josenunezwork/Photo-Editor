import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { findImportCaseViolations, isRefusedPath, readScannedFiles, resolutionCandidates } from './check-import-case';

let root = '';

function write(relPath: string, text = 'export {};\n'): void {
  mkdirSync(dirname(join(root, relPath)), { recursive: true });
  writeFileSync(join(root, relPath), text);
}

function scan(...files: string[]) {
  return findImportCaseViolations(root, files);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'import-case-'));
  write('src/lib/ColorMath.ts');
  write('src/lib/Brushes/index.ts');
  write('src/lib/util.ts');
  write('src/styles/Panel.css', '');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('import-case check', () => {
  it('fails a relative import whose case differs from the file on disk', () => {
    write('src/app.ts', "import { x } from './lib/colorMath';\nexport { x };\n");
    const { violations, checked } = scan('src/app.ts');
    expect(checked).toBe(1);
    expect(violations).toEqual([
      { file: 'src/app.ts', line: 1, specifier: './lib/colorMath', actual: 'src/lib/ColorMath.ts' },
    ]);
  });

  it('passes the same import spelled in the on-disk case', () => {
    write('src/app.ts', "import { x } from './lib/ColorMath';\n");
    expect(scan('src/app.ts')).toEqual({ violations: [], checked: 1, unparsed: [] });
  });

  it('checks @/ and /src/ aliases, directory segments and directory indexes', () => {
    write('scripts/tool.ts', [
      "import a from '@/lib/colormath';",
      "import b from '/src/LIB/util';",
      "import c from '@/lib/brushes';",
      "import d from '@/lib/Brushes';",
    ].join('\n'));
    const { violations } = scan('scripts/tool.ts');
    expect(violations.map(v => [v.line, v.actual])).toEqual([
      [1, 'src/lib/ColorMath.ts'],
      [2, 'src/lib/util.ts'],
      [3, 'src/lib/Brushes/index.ts'],
    ]);
  });

  it('reads re-exports, side-effect, dynamic, require and vi.mock specifiers, with ?query suffixes', () => {
    write('tests/a.test.ts', [
      "export * from '../src/lib/Util';",
      "import '../src/styles/panel.css?inline';",
      "const m = await import('../src/lib/UTIL.js');",
      "const r = require('../src/lib/util');",
      "vi.mock('@/lib/Util', () => ({}));",
    ].join('\n'));
    const { violations, checked } = scan('tests/a.test.ts');
    expect(checked).toBe(5);
    expect(violations.map(v => v.line)).toEqual([1, 2, 3, 5]);
    expect(violations[2]!.actual).toBe('src/lib/util.ts');
  });

  it('ignores package specifiers and imports that do not resolve at all', () => {
    write('src/app.ts', "import React from 'react';\nimport { y } from './lib/missing';\n");
    expect(scan('src/app.ts')).toEqual({ violations: [], checked: 1, unparsed: [] });
  });

  it('prefers an exact match over a case-folded one among the candidates', () => {
    // On Linux `./lib/util` resolves to util.ts even though a Util/ folder could also be spelled that way.
    write('src/lib/Util/index.ts');
    write('src/app.ts', "import { u } from './lib/util';\n");
    expect(scan('src/app.ts').violations).toEqual([]);
  });

  it('never lists the photo fixtures or a held-out folder, as a source or while resolving', () => {
    expect(isRefusedPath('tests/fixtures/photos')).toBe(true);
    expect(isRefusedPath('tests/fixtures/photos/x/y.ts')).toBe(true);
    expect(isRefusedPath('tests/eval/heldout/a.ts')).toBe(true);
    expect(isRefusedPath('tests/fixtures/photosynthesis.ts')).toBe(false);
    write('tests/fixtures/photos/Case.ts');
    write('tests/b.test.ts', "import './fixtures/photos/case';\n");
    expect(scan('tests/b.test.ts', 'tests/fixtures/photos/Case.ts').violations).toEqual([]);
  });

  it('tries a .js specifier against its TypeScript source', () => {
    // TypeScript substitutes the extension before trying the file as written.
    expect(resolutionCandidates('src/a.js').slice(0, 4)).toEqual(['src/a.ts', 'src/a.tsx', 'src/a.d.ts', 'src/a.js']);
  });

  it('scans only tracked sources and never returns a photo-fixture path', () => {
    const files = readScannedFiles();
    expect(files.length).toBeGreaterThan(1000);
    expect(files).toContain('scripts/check-comment-conventions.ts');
    expect(files.filter(isRefusedPath)).toEqual([]);
  });
});

describe('review round 1', () => {
  it('checks typed vi.importActual<T>() / vi.importMock<T>() and specifiers after an inline comment', () => {
    write('src/lib/ScatteredSpecks.ts');
    write('src/app.test.ts', [
      "const a = await vi.importActual<typeof Specks>('./lib/scatteredSpecks');",
      "const b = await vi.importActual<typeof import('./lib/ScatteredSpecks')>('./lib/scatteredSpecks');",
      "const c = await vi.importMock<{ f: () => void }>('./lib/scatteredSpecks');",
      "const d = await import(/* @vite-ignore */ './lib/scatteredSpecks');",
      "vi.mock(/* hoisted */ './lib/scatteredSpecks', () => ({}));",
    ].join('\n'));
    const { violations } = scan('src/app.test.ts');
    expect(violations.map(v => v.line)).toEqual([1, 2, 3, 4, 5]);
  });

  it('follows the resolution order: a trailing slash names a directory, and the first case-folded hit decides', () => {
    write('src/lib/brushes.ts');
    write('src/lib/Order.ts');
    write('src/lib/order/index.ts');
    write('src/app.ts', "import './lib/Brushes/';\nimport './lib/brushes/';\nimport './lib/order';\n");
    // macOS resolves `./lib/order` to Order.ts and Linux to order/index.ts: different modules.
    expect(scan('src/app.ts').violations.map(v => [v.line, v.actual])).toEqual([
      [2, 'src/lib/Brushes/index.ts'],
      [3, 'src/lib/Order.ts'],
    ]);
  });

  it('refuses photo-fixture paths in any case and with a leading ./', () => {
    expect(isRefusedPath('tests/fixtures/Photos/Case.ts')).toBe(true);
    expect(isRefusedPath('./tests/fixtures/photos/Case.ts')).toBe(true);
    expect(isRefusedPath('TESTS/Fixtures/PHOTOS')).toBe(true);
    write('tests/fixtures/photos/Case.ts', "import '../../../src/lib/colormath';\n");
    expect(scan('tests/fixtures/Photos/Case.ts')).toEqual({ violations: [], checked: 0, unparsed: [] });
  });

  it('ignores specifiers inside comments and string literals', () => {
    write('src/app.ts', [
      "// renamed from './lib/colorMath'",
      "// import './lib/colorMath'",
      "/* export * from './lib/colorMath' */",
      'const example = "import x from \'./lib/colorMath\'";',
      'const tpl = `import y from "./lib/colorMath"`;',
      "const re = /['\"]/u; import './lib/colorMath';",
    ].join('\n'));
    expect(scan('src/app.ts').violations.map(v => v.line)).toEqual([6]);
  });

  it('resolves .js, .mjs and .cjs specifiers to declaration files', () => {
    write('src/lib/Types.d.ts');
    write('src/lib/Mod.d.mts');
    write('src/lib/Com.d.cts');
    write('src/app.ts', "import type { X } from './lib/types.js';\nimport './lib/mod.mjs';\nimport './lib/com.cjs';\n");
    expect(scan('src/app.ts').violations.map(v => v.actual)).toEqual([
      'src/lib/Types.d.ts', 'src/lib/Mod.d.mts', 'src/lib/Com.d.cts',
    ]);
  });
});

describe('review round 2', () => {
  it('checks imports after a JSX closing tag or a non-null division', () => {
    const sources: Record<string, string> = {
      'src/A.tsx': "export const A = () => <div><p>x</p><button onClick={() => { void import('./lib/Util'); }}>go</button></div>;\n",
      'src/B.tsx': "export const B = () => <div><p>x</p>{`\n  multi\n`}</div>;\nexport const load = () => import('./lib/Util');\n",
      'src/D.ts': "const n = [1][0]! / 2; const m = import('./lib/Util'); const k = 4 / 2;\n",
      'src/R.ts': "const ok = !/['`]/u.test(s) && x; import('./lib/Util');\n",
    };
    for (const [file, text] of Object.entries(sources)) write(file, text);
    expect(scan(...Object.keys(sources)).violations.map(v => v.file)).toEqual(['src/A.tsx', 'src/B.tsx', 'src/D.ts', 'src/R.ts']);
  });

  it('tries the .ts substitution of a .js specifier before the file as written', () => {
    write('src/lib/foo.js');
    write('src/lib/Foo.ts');
    write('src/E.ts', "import { a } from './lib/foo.js';\n");
    expect(scan('src/E.ts').violations.map(v => v.actual)).toEqual(['src/lib/Foo.ts']);
  });

  it('refuses unnormalised spellings of the photo-fixture folder', () => {
    for (const path of ['tests//fixtures/photos/Case.ts', 'src/../tests/fixtures/photos/Case.ts', 'tests/./fixtures/Photos/Case.ts']) {
      expect(isRefusedPath(path), path).toBe(true);
    }
    let reads = 0;
    findImportCaseViolations(root, ['src/../tests/fixtures/photos/Case.ts'], () => { reads += 1; return ''; });
    expect(reads).toBe(0);
  });
});

describe('review round 3: specifiers come from the TypeScript parser', () => {
  const tick = '`';
  const cases: Array<[string, string]> = [
    ['src/r1.ts', `if (cond) /${tick}/.test(s);\nimport './lib/Util';\n`],
    ['src/r2.ts', "if (cond) /'/.test(s); import './lib/Util';\n"],
    ['src/r3.ts', `const a = 'hi';\nconst re =\n${' '.repeat(40)}/${tick}/;\nimport './lib/Util';\n`],
    ['src/r4.ts', `const ok = 1 < /${tick}/.source.length;\nimport './lib/Util';\n`],
    ['src/r5.tsx', `const A = <p>tick ${tick} here</p>;\nimport './lib/Util';\n`],
    ['src/d1.ts', "let i = 0; const n = i++ / 2; const m = import('./lib/Util'); const k = 4 / 2;\n"],
    ['src/d2.ts', "let i = 0; const n = i-- / 2; const m = import('./lib/Util'); const k = 4 / 2;\n"],
    ['src/d3.ts', "const n = {a:1}\n/ 2; const m = import('./lib/Util'); const k = 4 / 2;\n"],
  ];
  for (const [file, text] of cases) {
    it(`reports the wrong-case import in ${file}`, () => {
      write(file, text);
      expect(scan(file).violations.map(v => v.specifier)).toEqual(['./lib/Util']);
    });
  }

  it('reads import-equals, import types and typed mock calls', () => {
    write('src/forms.ts', [
      "import u = require('./lib/Util');",
      "type T = typeof import('./lib/Util');",
      "vi.unmock('./lib/Util'); vi.doMock<typeof u>('./lib/Util');",
    ].join('\n'));
    expect(scan('src/forms.ts').violations.map(v => v.line)).toEqual([1, 2, 3, 3]);
  });

  it('fails closed on a file the parser cannot read, naming it', () => {
    write('src/broken.ts', "import { from './lib/util';\nconst = ;\n");
    const result = scan('src/broken.ts');
    expect(result.unparsed.map(u => u.file)).toEqual(['src/broken.ts']);
  });
});
