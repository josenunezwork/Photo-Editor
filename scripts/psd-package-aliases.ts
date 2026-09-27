import { fileURLToPath } from 'node:url';

// Redirect only the bare imports. ag-psd's reader/writer registrations and
// Pako's unchanged decoder remain reachable through their package subpaths.
export const AG_PSD_SOURCE_ALIAS = {
  find: /^ag-psd$/,
  replacement: fileURLToPath(new URL('../node_modules/ag-psd/src/index.ts', import.meta.url)),
} as const;

export const PAKO_CODEC_ALIAS = {
  find: /^pako$/,
  replacement: fileURLToPath(new URL('../src/lib/project/psdCompressionAdapter.ts', import.meta.url)),
} as const;
