import { dirname, resolve } from 'node:path';
import type { Plugin } from 'vite';

const ENTRIES = new Map([
  ['src/lib/export/exportEncode.worker.ts', 'codec-worker-export'],
  ['src/lib/image/decode.worker.ts', 'codec-worker-decode'],
  ['src/lib/platform/recoveryResource.worker.ts', 'codec-worker-recovery'],
  ['src/ui/canvas/agent/partner/askPreparation.worker.ts', 'askPreparation.worker'],
  ['src/lib/automation/generalImage/pixelPreparation.worker.ts', 'pixelPreparation.worker'],
  ['src/ui/canvas/segmentation-lazy/subjectCutout.worker.ts', 'subjectCutout.worker'],
  ['src/ui/canvas/segmentation-lazy/objectSegmentation.worker.ts', 'objectSegmentation.worker'],
  ['src/ui/canvas/segmentation-lazy/promptSegmentation.worker.ts', 'promptSegmentation.worker'],
  ['src/ui/canvas/segmentation-lazy/largeFill.worker.ts', 'largeFill.worker'],
  ['src/ui/canvas/segmentation-lazy/strongCutter.worker.ts', 'strongCutter.worker'],
  ['src/lib/library/projectThumbnail.worker.ts', 'projectThumbnail.worker'],
]);


/** Compile reviewed photo workers with their callers so shared pixel math and codecs have one emitted identity. */
export function sharedCodecWorkers(root: string): Plugin {
  return {
    name: 'shared-codec-workers',
    apply: 'build',
    enforce: 'pre',
    transform(source, id) {
      if (!id.startsWith(`${root}/src/`) || (!source.includes('new Worker(new URL(') && !source.includes('?worker&url'))) return null;
      let changed = false;
      let code = source.replace(/new Worker\(new URL\((['"])([^'"]+\.worker\.ts)\1,\s*import\.meta\.url\)/g, (match, _quote: string, specifier: string) => {
        const absolute = resolve(dirname(id), specifier);
        const relative = absolute.slice(root.length + 1);
        if (!ENTRIES.has(relative)) return match;
        const reference = this.emitFile({ type: 'chunk', id: absolute, name: ENTRIES.get(relative) });
        changed = true;
        return `new Worker(import.meta.ROLLUP_FILE_URL_${reference}`;
      });
      code = code.replace(/import\s+([A-Za-z_$][\w$]*)\s+from\s*(['"])([^'"]+\.worker(?:\.ts)?)\?worker&url\2\s*;?/g, (match, binding: string, _quote: string, specifier: string) => {
        const absolute = resolve(dirname(id), specifier.endsWith('.ts') ? specifier : `${specifier}.ts`);
        const relative = absolute.slice(root.length + 1);
        if (!ENTRIES.has(relative)) return match;
        const reference = this.emitFile({ type: 'chunk', id: absolute, name: ENTRIES.get(relative) });
        changed = true;
        return `const ${binding} = import.meta.ROLLUP_FILE_URL_${reference};`;
      });
      return changed ? { code, map: null } : null;
    },
  };
}

/**
 * Vite's worker pass builds every `new Worker(new URL(...))` it transforms into a private IIFE copy and emits it even
 * when tree-shaking later drops the reference. The page pass owns the reviewed photo workers, so a worker graph that
 * reaches one (the engine probe reaches `pixelPreparationClient` through the image-worker client) gets a constructor
 * that throws into the caller's existing fallback instead of a duplicate worker file.
 */
export function sharedCodecWorkersInWorkerPass(root: string): Plugin {
  return {
    name: 'shared-codec-workers:worker-pass',
    apply: 'build',
    enforce: 'pre',
    // The recovery codec's worker is one of them: with it gone its pool only ever runs the codec in place.
    resolveId(source) {
      if (source.endsWith('/recoveryResourceClient')) return `${root}/src/lib/platform/recoveryResourceInWorker.ts`;
      return source.endsWith('/linkedFolderDates') ? `${root}/src/lib/library/linkedFolderDatesInWorker.ts` : null;
    },
    transform(source, id) {
      // IIFE output inlines every `import()`. A PDF is written by the page or by the reviewed export worker, never by these.
      if (id === `${root}/src/lib/export/exportEncoders.ts`) {
        if (!source.includes("import('./pdf')")) this.error('exportEncoders.ts no longer loads ./pdf on first use; update sharedCodecWorkersInWorkerPass with it.');
        return { code: source.replaceAll("import('./pdf')", "Promise.reject(new Error('./pdf is left out of workers.'))"), map: null };
      }
      if (!id.startsWith(`${root}/src/`) || (!source.includes('new Worker(new URL(') && !source.includes('?worker&url'))) return null;
      const reviewed = (specifier: string) => ENTRIES.has(resolve(dirname(id), specifier.endsWith('.ts') ? specifier : `${specifier}.ts`).slice(root.length + 1));
      if ([...source.matchAll(/(['"])([^'"]+\.worker(?:\.ts)?)\?worker&url\1/g)].some(match => reviewed(match[2]!))) {
        this.error(`${id.slice(root.length + 1)} imports a reviewed photo worker URL inside a worker; start that worker from the page instead.`);
      }
      let changed = false;
      const code = source.replace(/new Worker\(new URL\((['"])([^'"]+\.worker\.ts)\1,\s*import\.meta\.url\)/g, (match, _quote: string, specifier: string) => {
        if (!reviewed(specifier)) return match;
        changed = true;
        return "new Worker((() => { throw new Error('Photo workers start from the page.'); })()";
      });
      return changed ? { code, map: null } : null;
    },
  };
}

export function isSharedCodecWorkerEntry(id: string | null): boolean {
  return id !== null && [...ENTRIES.keys()].some(path => id.endsWith(`/${path}`));
}

export function sharedPhotoWorkerOutputRoot(id: string | null): string {
  return id?.endsWith('/askPreparation.worker.ts') || id?.endsWith('/pixelPreparation.worker.ts') ? 'agent-lazy' : 'worker-lazy';
}
