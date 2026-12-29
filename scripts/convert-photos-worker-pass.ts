import type { Plugin } from 'vite';

const PDF_WRITER = "await import('./pdf')";

/**
 * Convert Photos writes a PDF's pages as JPEG in its worker and puts the PDF together in the page, but worker builds are
 * IIFE, which inlines every `import()`, so the PDF writer of `exportEncoders.ts` shipped in that worker too. Its build
 * replaces the writer with a rejection that names it, and only its build: the export worker writes PDFs.
 */
export function convertPhotosWorkerPass(): Plugin {
  let isConvertPhotos = false;
  return {
    name: 'convert-photos:worker-pass',
    apply: 'build',
    enforce: 'pre',
    buildStart({ input }) {
      isConvertPhotos = Object.values(input).join('').includes('/convertPhotos/convertPhotos.worker.ts');
    },
    transform(source, id) {
      if (!isConvertPhotos) return null;
      if (id.endsWith('/src/lib/export/pdf.ts')) this.error('The Convert Photos worker reaches src/lib/export/pdf.ts, which only the page uses.');
      if (!id.endsWith('/src/lib/export/exportEncoders.ts')) return null;
      if (!source.includes(PDF_WRITER)) this.error(`exportEncoders.ts no longer holds ${PDF_WRITER}; update convert-photos-worker-pass.ts with it.`);
      return { code: source.replaceAll(PDF_WRITER, "await Promise.reject(new Error('./pdf is left out of the Convert Photos worker.'))"), map: null };
    },
  };
}
