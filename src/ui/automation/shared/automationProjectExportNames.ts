import { batchExportBaseName } from '@/lib/library/batchExport';
import { sanitizeFileName } from '@/lib/project/projectFileKinds';

/** De-collide after the encoder's sanitation so distinct display names cannot overwrite one export. */
export function automationProjectExportNames(refs: readonly { id: string; title: string }[], format: 'jpeg' | 'png' | 'webp') {
  const used = new Set<string>();
  const extension = format === 'jpeg' ? '.jpg' : '.' + format;
  return refs.map(ref => {
    const base = batchExportBaseName(sanitizeFileName(ref.title)).replaceAll('.', '_').slice(0, 180);
    let fileName = base + extension, suffix = 2;
    while (used.has(fileName.toLowerCase())) fileName = base + '_' + suffix++ + extension;
    used.add(fileName.toLowerCase());
    return { id: ref.id, fileName };
  });
}
