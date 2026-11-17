import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { minify } from 'terser';
import type { Plugin } from 'vite';

/** Upstream loaders stay readable and byte-identical to @litertjs/core@2.5.3 in public/. */
export const LITERT_LOADER_SOURCE_SHA256 = {
  'litert_wasm_compat_internal.js': '4d8f894b7883654fd6e8439730aa41e79ceaab7d19184fc4f1f0b0f1a2a2c8a5',
  'litert_wasm_internal.js': '68efb69f770e3f76aff36a377de629ca496c131b86ac0f0f4b592a1543a898eb',
} as const;

export async function minifyLiteRtLoader(source: string, name: keyof typeof LITERT_LOADER_SOURCE_SHA256): Promise<string> {
  if (createHash('sha256').update(source).digest('hex') !== LITERT_LOADER_SOURCE_SHA256[name]) {
    throw new Error(`LiteRT source loader ${name} differs from the reviewed upstream file.`);
  }
  // Public assets bypass Vite's minifier. Only remove formatting and comments:
  // Emscripten's runtime names, property keys, branches and WASM pairing stay intact.
  const result = await minify(source, { compress: false, mangle: false, format: { comments: 'some' } });
  if (!result.code) throw new Error(`LiteRT loader ${name} produced no JavaScript.`);
  return result.code;
}

/** Minify copied loaders after Vite writes public assets; dev and upstream files stay untouched. */
export function minifyLiteRtRuntime(outDir: string): Plugin {
  return {
    name: 'minify-litert-runtime',
    apply: 'build',
    async writeBundle() {
      for (const name of Object.keys(LITERT_LOADER_SOURCE_SHA256) as (keyof typeof LITERT_LOADER_SOURCE_SHA256)[]) {
        const path = resolve(outDir, 'litert-wasm', name);
        const source = await readFile(path, 'utf8');
        await writeFile(path, await minifyLiteRtLoader(source, name), 'utf8');
      }
    },
  };
}
