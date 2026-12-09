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
    expect(scan('src/app.ts')).toEqual({ violations: [], checked: 1 });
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
    expect(scan('src/app.ts')).toEqual({ violations: [], checked: 1 });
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
    expect(resolutionCandidates('src/a.js').slice(0, 3)).toEqual(['src/a.js', 'src/a.ts', 'src/a.tsx']);
  });

  it('scans only tracked sources and never returns a photo-fixture path', () => {
    const files = readScannedFiles();
    expect(files.length).toBeGreaterThan(1000);
    expect(files).toContain('scripts/check-comment-conventions.ts');
    expect(files.filter(isRefusedPath)).toEqual([]);
  });
});
