import { dirname, resolve } from 'node:path';
import type { Plugin } from 'vite';

const ENTRIES = new Map([
  ['src/lib/export/exportEncode.worker.ts', 'codec-worker-export'],
  ['src/lib/image/decode.worker.ts', 'codec-worker-decode'],
  ['src/lib/platform/recoveryResource.worker.ts', 'codec-worker-recovery'],
]);


/** Compile codec workers with their callers so their pure codecs have one emitted identity. */
export function sharedCodecWorkers(root: string): Plugin {
  return {
    name: 'shared-codec-workers',
    apply: 'build',
    enforce: 'pre',
    transform(source, id) {
      if (!id.startsWith(`${root}/src/`) || !source.includes('new Worker(new URL(')) return null;
      let changed = false;
      const code = source.replace(/new Worker\(new URL\((['"])([^'"]+\.worker\.ts)\1,\s*import\.meta\.url\)/g, (match, _quote: string, specifier: string) => {
        const absolute = resolve(dirname(id), specifier);
        const relative = absolute.slice(root.length + 1);
        if (!ENTRIES.has(relative)) return match;
        const reference = this.emitFile({ type: 'chunk', id: absolute, name: ENTRIES.get(relative) });
        changed = true;
        return `new Worker(import.meta.ROLLUP_FILE_URL_${reference}`;
      });
      return changed ? { code, map: null } : null;
    },
  };
}

export function isSharedCodecWorkerEntry(id: string | null): boolean {
  return id !== null && [...ENTRIES.keys()].some(path => id.endsWith(`/${path}`));
}
