import type { Plugin } from 'vite';

/**
 * Modules `Compositor` loads on first use for work only the editor page starts: painting, document geometry, Ask's
 * native captures and the subject cutout. A worker drives a Compositor too (product Keep), but calls none of it.
 */
export const COMPOSITOR_PAGE_ONLY_IMPORTS = [
  './boundedDocumentGeometry',
  './gl/creativePartnerCaptureLease',
  './gl/creativePartnerGpuProof',
  './gl/creativePartnerTileReadback',
  './gl/subjectCutoutGpuRefine',
  './gpuPaint',
] as const;

/**
 * Worker builds are IIFE, which inlines every `import()`, so a lazy import in `Compositor` still ships in each worker
 * that holds one. The worker build replaces these with a rejection, and fails if another path reaches the module.
 * A worker that comes to need one must take it off the list: the rejection names the module.
 */
export function compositorPageOnlyInWorkerPass(): Plugin {
  return {
    name: 'compositor-page-only:worker-pass',
    apply: 'build',
    enforce: 'pre',
    transform(source, id) {
      const reached = COMPOSITOR_PAGE_ONLY_IMPORTS.find((specifier) => id.endsWith(`/src/engine/${specifier.slice(2)}.ts`));
      if (reached) this.error(`A worker reaches src/engine/${reached.slice(2)}.ts, which only the editor page uses.`);
      if (!id.endsWith('/src/engine/Compositor.ts')) return null;
      let code = source;
      for (const specifier of COMPOSITOR_PAGE_ONLY_IMPORTS) {
        const literal = `import('${specifier}')`;
        // `typeof import(…)` and `import(…).Name` are types, which the compiler removes.
        const pieces = code.split(literal);
        let replaced = 0;
        code = pieces.reduce((before, after) => {
          const isType = before.endsWith('typeof ') || /^\.[A-Z]/.test(after);
          if (!isType) replaced += 1;
          return before + (isType ? literal : `Promise.reject(new Error('${specifier} is left out of workers.'))`) + after;
        });
        if (replaced === 0) this.error(`Compositor.ts no longer loads ${specifier} on first use; update COMPOSITOR_PAGE_ONLY_IMPORTS with it.`);
      }
      return { code, map: null };
    },
  };
}
