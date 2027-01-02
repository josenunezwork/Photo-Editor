/** Bundling knowChild (import.meta + ESM package resolution from tmpdir) and aborting onChip without poisoning GPU. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { expect, it } from 'vitest';

import { bundleKnowChild, knowAside, replaceImportMeta } from './knowAside';
import type { OnChip } from './setCuts';

function writeBoxJpg(path: string, rgb: readonly [number, number, number]): void {
  const width = 64, height = 64, data = Buffer.alloc(width * height * 4, 255);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      data.set(x > 16 && x < 48 && y > 16 && y < 48 ? rgb : [230, 230, 230], (y * width + x) * 4);
    }
  }
  writeFileSync(path, jpeg.encode({ data, width, height }, 90).data);
}

it('replaces bare import.meta expressions without touching strings, comments, templates, or regex literals', async () => {
  const path = "/tmp/owner's checkout/desktop/scripts/askHarness/sample.ts";
  const source = [
    "const literal = 'import.meta.url';",
    'const doubleLiteral = "import.meta.dirname";',
    'const templateLiteral = `keep import.meta.url and ${import.meta.dirname}`;',
    "const regex = /['\"]/g;",
    '// comment import.meta.url',
    '/* block import.meta.dirname */',
    'export const here = [import.meta.url, import.meta.dirname, literal, doubleLiteral, templateLiteral, regex];',
  ].join('\n');
  const out = replaceImportMeta(source, path);
  expect(out).toContain("const literal = 'import.meta.url';");
  expect(out).toContain('const doubleLiteral = "import.meta.dirname";');
  expect(out).toContain("const regex = /['\"]/g;");
  expect(out).toContain('// comment import.meta.url');
  expect(out).toContain('/* block import.meta.dirname */');
  expect(out).toContain(`"file:///tmp/owner's%20checkout/desktop/scripts/askHarness/sample.ts"`);
  expect(out).toContain(`"/tmp/owner's checkout/desktop/scripts/askHarness"`);
  expect(out.match(/import\.meta\.(?:url|dirname)/gu)).toHaveLength(5);
  const { transform } = await import('esbuild');
  const parsed = await transform(out, { loader: 'ts' });
  expect(parsed.warnings).toEqual([]);
});

it('bundles knowChild without pulling knowAside in, handles apostrophe paths, and resolves bare ESM @litertjs/core from tmpdir', async () => {
  const built = await bundleKnowChild();
  const base = mkdtempSync(join(tmpdir(), 'know-aside-'));
  const apostropheDir = join(base, "owner's checkout");
  try {
    const code = readFileSync(built.outfile, 'utf8');
    expect(code).not.toContain('own-place');
    const probe = join(built.folder, 'probeImport.cjs');
    writeFileSync(probe, 'import("@litertjs/core").then((m) => console.log(typeof m.loadLiteRt));\n');
    const resolved = execFileSync(process.execPath, [probe], { encoding: 'utf8' }).trim();
    expect(resolved).toBe('function');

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

it('aborts cleanly during onChip without poisoning GPU for later photos or falling back to CPU', async () => {
  const base = mkdtempSync(join(tmpdir(), 'know-aside-abort-'));
  const masks = join(base, 'masks');
  mkdirSync(masks, { recursive: true });
  const p1 = join(base, 'p1.jpg'), p2 = join(base, 'p2.jpg');
  writeBoxJpg(p1, [180, 40, 40]);
  writeBoxJpg(p2, [40, 180, 40]);

  let onChipCalls = 0;
  const onChip: OnChip = async (_photo, signal) => {
    onChipCalls += 1;
    if (onChipCalls === 1) {
      await new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason ?? new Error('aborted')), { once: true });
      });
    }
    const alpha = new Uint8Array(64 * 64);
    for (let y = 17; y < 48; y += 1) for (let x = 17; x < 48; x += 1) alpha[y * 64 + x] = 255;
    return { width: 64, height: 64, alpha };
  };

  const aside = knowAside(masks, null, () => undefined, onChip);
  try {
    const ac1 = new AbortController();
    const first = aside.know(p1, { name: 'p1.jpg', print: 'p1-abort', how: {} }, ac1.signal);
    const deadline = Date.now() + 10_000;
    while (onChipCalls === 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 25));
    expect(onChipCalls).toBe(1);
    ac1.abort(new Error('USER_STOPPED'));
    await expect(first).rejects.toThrow('USER_STOPPED');
    expect(existsSync(join(masks, 'p1-abort.mask'))).toBe(false);

    const second = await aside.know(p2, { name: 'p2.jpg', print: 'p2-after-abort', how: {} }, new AbortController().signal);
    expect(onChipCalls).toBeGreaterThanOrEqual(2);
    expect(existsSync(join(masks, 'p2-after-abort.mask'))).toBe(true);
    expect(second.facts.facts).not.toBeNull();
  } finally {
    aside.close();
    rmSync(base, { recursive: true, force: true });
  }
});
