import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { minify } from 'terser';
import type { Plugin } from 'vite';
import { checkBuiltIsolationHeaders, checkHeaderLimits } from './check-isolation-headers';

/** Upstream loaders stay readable and byte-identical to @litertjs/core@2.5.3 in public/. */
export const LITERT_LOADER_SOURCE_SHA256 = {
  'litert_wasm_compat_internal.js': '4d8f894b7883654fd6e8439730aa41e79ceaab7d19184fc4f1f0b0f1a2a2c8a5',
  'litert_wasm_internal.js': '68efb69f770e3f76aff36a377de629ca496c131b86ac0f0f4b592a1543a898eb',
  'litert_wasm_threaded_internal.js': '92fe7a720c6deedaa1194c011c79a005ea4f6fc98f533b661cf7900760ab4849',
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

/**
 * The threaded build needs a cross-origin isolated page, which `public/_headers` prepares for (see
 * scripts/check-isolation-headers.ts). A hosted build must never be one: its sign-in step is a frame from another site
 * that does not opt in. Every such line is therefore dropped there, with any rule left empty, and hosted models use one
 * thread. `inspectHostedDist` fails a hosted build that still has one.
 */
export const withoutIsolation = (headers: string): string => headers
  .replace(/^[ \t]*Cross-Origin-Embedder-Policy:.*\n/gim, '')
  .replace(/^[^\s#][^\n]*\n(?:[ \t]*\n|(?![\s\S]))/gm, '');
const isHostedBuild = () => process.env.VITE_HOSTED_ACCESS_ENABLED?.trim().toLowerCase() === 'true';
const isAgenticBuild = () => process.env.VITE_AGENTIC_BUILD?.trim().toLowerCase() === 'true';

/**
 * Minify copied loaders after Vite writes public assets; dev and upstream files stay untouched.
 * The directory is the one Vite actually wrote to (`--outDir` included); `outDir` is only a fallback.
 * A copy that is already the reviewed minified form (a re-run into the same directory) is left as is.
 */
export function minifyLiteRtRuntime(outDir?: string): Plugin {
  let publicDir = null as string | null;
  let resolvedOutDir = null as string | null;
  let writtenTo = null as string | null;
  return {
    name: 'minify-litert-runtime',
    apply: 'build',
    configResolved(config) {
      publicDir = config.publicDir || null;
      resolvedOutDir = resolve(config.root, config.build.outDir);
    },
    async writeBundle(options) {
      const directory = options.dir ?? resolvedOutDir ?? outDir;
      if (!directory) throw new Error('LiteRT minifier could not determine the build output directory.');
      const reviewedDir = publicDir ?? resolve(import.meta.dirname, '..', 'public');
      for (const name of Object.keys(LITERT_LOADER_SOURCE_SHA256) as (keyof typeof LITERT_LOADER_SOURCE_SHA256)[]) {
        const path = resolve(directory, 'litert-wasm', name);
        const source = await readFile(path, 'utf8');
        if (createHash('sha256').update(source).digest('hex') !== LITERT_LOADER_SOURCE_SHA256[name]) {
          const reviewed = await readFile(resolve(reviewedDir, 'litert-wasm', name), 'utf8');
          if (source === (await minifyLiteRtLoader(reviewed, name))) continue;
        }
        await writeFile(path, await minifyLiteRtLoader(source, name), 'utf8');
      }
      writtenTo = directory;
      if (!isHostedBuild()) return;
      const headers = resolve(directory, '_headers');
      await writeFile(headers, withoutIsolation(await readFile(headers, 'utf8')), 'utf8');
    },
    // After every plugin has written `_headers` (the CSP line is rewritten when the bundle closes), so the file checked
    // is the one that ships.
    closeBundle: {
      order: 'post',
      sequential: true,
      async handler() {
        if (!writtenTo) return;
        // The desktop shell loads the agentic build from app://, where no host reads `_headers`.
        if (isAgenticBuild()) return;
        const headers = resolve(writtenTo, '_headers');
        const errors = !isHostedBuild() ? checkBuiltIsolationHeaders(writtenTo)
          : existsSync(headers) ? checkHeaderLimits(await readFile(headers, 'utf8')) : [];
        if (errors.length) throw new Error(errors.join('\n'));
      },
    },
  };
}
