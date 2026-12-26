import { photosPdf, type NamedFile } from '@/lib/export/convertPhotos/convertDelivery';
import type { ConvertSettings } from '@/lib/export/convertPhotos/convertPhotosModel';
import { batchExportBaseName, decollideExportStems, sanitizeBatchExportStem } from '@/lib/library/batchExportNames';

/** `photo-01`, `photo-02` … A name that ends in a year, or in no number, gets one of its own. */
function numberedStems(first: string, count: number): string[] {
  const typed = first.trim();
  const digits = /(?:^|\D)(?:19|20)\d\d$/.test(typed) ? '' : /\d*$/.exec(typed)![0];
  const lead = digits || !typed ? typed.slice(0, typed.length - digits.length) : `${typed}-`;
  const from = digits ? Number(digits) : 1;
  const width = Math.max(digits.length, String(from + count - 1).length);
  return Array.from({ length: count }, (_, index) => sanitizeBatchExportStem(lead + String(from + index).padStart(width, '0')));
}

/** The name each photo is saved under, never the same twice. */
export function convertedNames(
  fileNames: readonly string[], { format, names, ending, numbered }: Pick<ConvertSettings, 'format' | 'names' | 'ending' | 'numbered'>,
): string[] {
  const row = names === 'numbered' ? numberedStems(numbered, fileNames.length) : null;
  return decollideExportStems(fileNames.map((name, index) => ({
    id: name, title: name,
    stem: row ? row[index]! : sanitizeBatchExportStem(batchExportBaseName(name) + (names === 'ending' ? ending : '')),
  })), `.${format === 'jpeg' ? 'jpg' : format}`).map((entry) => entry.fileName);
}

/** The files as they are saved: named, and wrapped when they are PDFs. */
export async function convertedFiles(
  photos: readonly { readonly file: Pick<File, 'name'>; readonly made: Parameters<typeof photosPdf>[0][number] }[], settings: ConvertSettings,
): Promise<NamedFile[]> {
  const pdf = settings.format === 'pdf';
  if (pdf && settings.onePdf) return [{ name: `${batchExportBaseName(settings.pdfName)}.pdf`, blob: await photosPdf(photos.map((photo) => photo.made)) }];
  const names = convertedNames(photos.map((photo) => photo.file.name), settings);
  return Promise.all(photos.map(async ({ made }, index) => ({ name: names[index]!, blob: pdf ? await photosPdf([made]) : made.file })));
}
