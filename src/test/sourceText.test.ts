import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { codeOnly } from './sourceText';

const HERE = import.meta.dirname ?? __dirname;

describe('codeOnly', () => {
  it('blanks a line comment, a trailing comment and a block, keeping every line', () => {
    const source = [
      '// fetch( lives only in this sentence',
      'const a = 1; // fetch( again',
      '/*',
      ' * fetch( in a block',
      ' */',
      'const b = 2;',
    ].join('\n');
    const code = codeOnly(source);
    expect(code).not.toMatch(/fetch\(/u);
    expect(code.split('\n')).toHaveLength(6);
    expect(code.split('\n')[1]).toBe('const a = 1;                ');
    expect(code).toContain('const b = 2;');
  });

  it('keeps column positions, so a failure excerpt still points at the real code', () => {
    const source = 'const x = 1; // dispatch\nconst dispatch = 2;';
    const code = codeOnly(source);
    expect(code.indexOf('const dispatch')).toBe(source.indexOf('const dispatch'));
  });

  it('keeps string, template and regex literals, so a banned token cannot hide in quotes', () => {
    const source = [
      "const url = 'https://example.test/fetch(';",
      'const call = `${base}/fetch(`;',
      'const pattern = /fetch\\(/u;',
      "const notAComment = '// fetch( is code here';",
      "const notABlock = '/* fetch( is code here */';",
    ].join('\n');
    const code = codeOnly(source);
    expect(code).toBe(source);
  });

  it('blanks a JSDoc @example block and a JSX comment interior, keeping the JSX braces', () => {
    const source = [
      '/**',
      ' * @example',
      ' * const bad = localStorage.getItem("x");',
      ' */',
      'const node = <div>{/* localStorage is refused here */}</div>;',
    ].join('\n');
    const code = codeOnly(source);
    expect(code).not.toMatch(/localStorage/u);
    expect(code).toContain('<div>{');
    expect(code).toContain('}</div>;');
  });

  it('does not mistake a division or a regex containing slashes for a comment', () => {
    const source = [
      'const half = total / 2;',
      'const protocolLess = /^https?:\\/\\//u;',
      'const klass = /[/*]/u;',
      'const kept = 1;',
    ].join('\n');
    expect(codeOnly(source)).toBe(source);
  });

  it('reads its own module: the doc comment names `fetch(`, the code does not', () => {
    const self = readFileSync(join(HERE, 'sourceText.ts'), 'utf8');
    expect(self).toMatch(/fetch\(/u);
    expect(codeOnly(self)).not.toMatch(/fetch\(/u);
  });
});
