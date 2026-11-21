import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Plugin } from 'vite';

export const exportJpegEncoderSpecifier = 'jpeg-js/lib/encoder.js';
export const exportJpegEncoderModuleId = '\0export-jpeg-encoder';
const require = createRequire(import.meta.url);

/** Expose the pinned JPEG encoder as ESM without its decoder or a browser Buffer global. */
export function exportJpegEncoderPlugin(): Plugin {
  return {
    name: 'export-jpeg-encoder',
    enforce: 'pre',
    resolveId(id) {
      return id === exportJpegEncoderSpecifier ? exportJpegEncoderModuleId : null;
    },
    load(id) {
      if (id !== exportJpegEncoderModuleId) return null;
      const path = require.resolve(exportJpegEncoderSpecifier);
      this.addWatchFile(path);
      const source = readFileSync(path, 'utf8');
      return `const module = {};
const Buffer = { from: bytes => Uint8Array.from(bytes) };
${source}
export default module.exports;
`;
    },
  };
}
