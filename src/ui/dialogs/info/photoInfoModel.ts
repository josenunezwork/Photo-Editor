import { projectExportOriginalSource } from '@/ui/projects/projectEditExport';
import { documentCamera, documentCapturedAt, documentRating } from '@/ui/projects/browserModel';
import { flagBadge, ratingLabel } from '@/ui/projects/detailModel';
import { hasLinkedOriginal } from '@/ui/projects/projectPhotoCardMeta';
import { linkedSourceName, type AnyLinkedSource } from '@/lib/library/linkedSource';
import { photoReplacementEpoch } from '@/lib/library/projectPhotoHead';
import { formatMegapixels } from '@/lib/library/projectStats';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { byteSizeText } from '@/lib/shell/byteFormat';
import { dimensionText } from '@/lib/shell/copyFormat';
import { exactTimeText } from '@/lib/shell/timeFormat';
import { INFO_COPY as COPY } from './infoCopy';
import { fileTypeName, infoRows, type InfoRow, type InfoSection } from './infoSheetModel';

/** What the linked file itself says, read only when this app already holds access to it. */
export type LinkedFileFacts =
  | { readonly state: 'reading' }
  | { readonly state: 'ready'; readonly type: string; readonly byteSize: number; readonly modified: number }
  | { readonly state: 'no-access' | 'missing' | 'unavailable' };

/** The file this photo's own Export reads for the original, which is also the file whose size and type the sheet shows. */
export function photoInfoFileSource(ref: LibraryDocumentRef): AnyLinkedSource | undefined {
  return projectExportOriginalSource(ref);
}

export function photoFileName(ref: LibraryDocumentRef): string | null {
  const source = photoInfoFileSource(ref);
  if (source) return linkedSourceName({ source });
  const imported = ref.importedSnapshot;
  // After a photo was replaced, the first import's record describes the file before it.
  return imported?.sourceFilename && photoReplacementEpoch(ref) === 0 ? imported.sourceFilename : null;
}

function whereText(ref: LibraryDocumentRef): string {
  switch (ref.source.kind) {
    case 'handle': return COPY.whereLinked;
    case 'folder': return COPY.whereFolder(ref.source.path);
    case 'snapshot': return COPY.whereSaved;
    case 'placeholder': return COPY.whereElsewhere;
  }
}

export function pixelSizeText(width: number, height: number): string {
  return `${dimensionText(Math.round(width), Math.round(height))} · ${formatMegapixels(width * height)}`;
}

export function cameraInfoSection(ref: LibraryDocumentRef): InfoSection {
  const capturedAt = documentCapturedAt(ref);
  const camera = documentCamera(ref);
  const rows = infoRows([
    capturedAt !== null && { label: COPY.dateTaken, value: exactTimeText(capturedAt) },
    camera !== null && { label: COPY.camera, value: camera },
  ]);
  return { title: COPY.sections.camera, rows, note: rows.length === 0 ? COPY.noCamera : undefined };
}

/** Newest first, numbered from the oldest, as the version history list numbers them. */
export function versionsInfoSection(ref: LibraryDocumentRef): InfoSection {
  const oldestFirst = [...(ref.versions ?? [])].sort((a, b) => a.savedAt - b.savedAt);
  const rows: InfoRow[] = oldestFirst.map((version, index) => ({
    label: COPY.version(index + 1),
    value: [
      exactTimeText(version.savedAt),
      version.width && version.height ? dimensionText(version.width, version.height) : null,
      version.pinned ? COPY.pinned : null,
    ].filter(Boolean).join(' · '),
  })).reverse();
  if (hasLinkedOriginal(ref)) rows.push({ label: COPY.original, value: COPY.whereLinked });
  return { title: COPY.sections.versions, rows, note: rows.length === 0 ? COPY.noVersions : undefined };
}

function spaceUsed(ref: LibraryDocumentRef): number {
  return (ref.versions ?? []).reduce((total, version) => total + version.estimatedBytes, ref.storageBytes ?? 0);
}

/** The sheet's sections. A fact nobody recorded has no row. */
export function photoInfoSections(ref: LibraryDocumentRef, facts: LinkedFileFacts | null, status: string | null = null): InfoSection[] {
  const fileName = photoFileName(ref);
  const imported = photoReplacementEpoch(ref) === 0 ? ref.importedSnapshot : undefined;
  const byteSize = facts?.state === 'ready' ? facts.byteSize : facts ? null : imported?.byteLength ?? null;
  const type = fileTypeName(facts?.state === 'ready' ? facts.type : null, fileName);
  const space = spaceUsed(ref);
  return [
    {
      title: COPY.sections.file,
      rows: infoRows([
        ref.title !== fileName && { label: COPY.name, value: ref.title },
        fileName !== null && { label: COPY.fileName, value: fileName },
        type !== null && { label: COPY.type, value: type },
        ref.width > 0 && ref.height > 0 && { label: COPY.size, value: pixelSizeText(ref.width, ref.height) },
        byteSize !== null && { label: COPY.fileSize, value: byteSizeText(byteSize) },
        facts?.state === 'ready' && facts.modified > 0 && { label: COPY.modified, value: exactTimeText(facts.modified) },
        { label: COPY.where, value: whereText(ref) },
      ]),
      note: facts?.state === 'no-access' ? COPY.noFileAccess : facts?.state === 'missing' ? COPY.fileMissing : undefined,
    },
    cameraInfoSection(ref),
    {
      title: COPY.sections.project,
      rows: infoRows([
        status !== null && { label: COPY.status, value: status },
        flagBadge(ref) !== null && { label: COPY.flag, value: flagBadge(ref) ?? '' },
        documentRating(ref) !== null && { label: COPY.rating, value: ratingLabel(ref) },
        Boolean(ref.product?.title?.trim()) && { label: COPY.product, value: ref.product?.title?.trim() ?? '' },
        Boolean(ref.product?.sku?.trim()) && { label: COPY.sku, value: ref.product?.sku?.trim() ?? '' },
        { label: COPY.added, value: exactTimeText(ref.addedAt) },
        typeof ref.lastOpenedAt === 'number' && { label: COPY.opened, value: exactTimeText(ref.lastOpenedAt) },
        space > 0 && { label: COPY.space, value: byteSizeText(space) },
      ]),
    },
    versionsInfoSection(ref),
  ];
}

export function photoPrivacyLine(ref: LibraryDocumentRef): string {
  if (ref.source.kind === 'handle' || ref.source.kind === 'folder') return COPY.privacy.linked;
  return photoInfoFileSource(ref) ? COPY.privacy.original : COPY.privacy.saved;
}
