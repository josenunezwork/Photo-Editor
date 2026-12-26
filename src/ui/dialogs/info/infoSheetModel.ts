import { APP_SHORT_NAME } from '@/lib/brand';

export interface InfoRow {
  readonly label: string;
  readonly value: string;
}

export interface InfoSection {
  readonly title: string;
  readonly rows: readonly InfoRow[];
  /** A sentence in place of, or after, the rows. */
  readonly note?: string;
}

/** Everything on the sheet as plain text: a heading, its rows, then a blank line. */
export function infoSheetText(sections: readonly InfoSection[]): string {
  return sections.filter(section => section.rows.length > 0)
    .map(section => [section.title, ...section.rows.map(row => `${row.label}: ${row.value}`)].join('\n'))
    .join('\n\n');
}

/** Drops the facts nobody recorded, so the sheet never shows an empty row. */
export function infoRows(rows: readonly (InfoRow | null | false | undefined)[]): InfoRow[] {
  return rows.filter((row): row is InfoRow => Boolean(row));
}

const TYPE_NAMES: Readonly<Record<string, string>> = {
  jpg: 'JPEG', jpeg: 'JPEG', jpe: 'JPEG', png: 'PNG', webp: 'WebP', gif: 'GIF', bmp: 'BMP', avif: 'AVIF',
  heic: 'HEIC', heif: 'HEIF', hif: 'HEIF', dng: 'DNG', nef: 'NEF', arw: 'ARW', tif: 'TIFF', tiff: 'TIFF', svg: 'SVG',
  psd: 'Photoshop', psb: 'Photoshop', ora: 'OpenRaster', gates: `${APP_SHORT_NAME} project`, gimpshop: `${APP_SHORT_NAME} project`,
};

/** `'JPEG'` from the type the file reported, else from its name's ending; null when neither is a type the app names. */
export function fileTypeName(type: string | null | undefined, fileName: string | null | undefined): string | null {
  const reported = /^image\/(?:x-)?([a-z0-9]+)/u.exec(type?.toLowerCase() ?? '')?.[1];
  const ending = /\.([a-z0-9]+)$/iu.exec(fileName ?? '')?.[1]?.toLowerCase();
  return (reported && TYPE_NAMES[reported]) || (ending && TYPE_NAMES[ending]) || null;
}
