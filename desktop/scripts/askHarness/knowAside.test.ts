/** Bundling knowChild without self-mangling string literals or breaking on paths with apostrophes. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { bundleKnowChild, replaceImportMeta } from './knowAside';

it('replaces bare import.meta expressions without touching strings or comments, even on paths with apostrophes', async () => {
  const path = "/tmp/owner's checkout/desktop/scripts/askHarness/sample.ts";
  const source = [
    "const literal = 'import.meta.url';",
    'const doubleLiteral = "import.meta.dirname";',
    'const templateLiteral = `keep import.meta.url and ${import.meta.dirname}`;',
    '// comment import.meta.url',
    '/* block import.meta.dirname */',
    'export const here = [import.meta.url, import.meta.dirname, literal, doubleLiteral, templateLiteral];',
  ].join('\n');
  const out = replaceImportMeta(source, path);
  expect(out).toContain("const literal = 'import.meta.url';");
  expect(out).toContain('const doubleLiteral = "import.meta.dirname";');
  expect(out).toContain('// comment import.meta.url');
  expect(out).toContain('/* block import.meta.dirname */');
  expect(out).toContain(`"file:///tmp/owner's%20checkout/desktop/scripts/askHarness/sample.ts"`);
  expect(out).toContain(`"/tmp/owner's checkout/desktop/scripts/askHarness"`);
  const { transform } = await import('esbuild');
  const parsed = await transform(out, { loader: 'ts' });
  expect(parsed.warnings).toEqual([]);
});

it('bundles knowChild without pulling knowAside in, and handles entries under apostrophe directories', async () => {
  const built = await bundleKnowChild();
  const base = mkdtempSync(join(tmpdir(), 'know-aside-'));
  const apostropheDir = join(base, "owner's checkout");
  try {
    const code = readFileSync(built.outfile, 'utf8');
    expect(code).not.toContain('own-place');
    mkdirSync(apostropheDir, { recursive: true });
    const entry = join(apostropheDir, 'entry.ts');
    writeFileSync(entry, `const lit = 'import.meta.url'; export const out = [lit, import.meta.url, import.meta.dirname];\n`);
    const second = await bundleKnowChild(entry);
    try {
      const secondCode = readFileSync(second.outfile, 'utf8');
      expect(secondCode).toContain("owner's checkout");
    } finally {
      rmSync(second.folder, { recursive: true, force: true });
    }
  } finally {
    rmSync(built.folder, { recursive: true, force: true });
    rmSync(base, { recursive: true, force: true });
  }
});
