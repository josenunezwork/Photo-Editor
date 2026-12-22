import { documentSaveStatusText, formatDpi, type ProjectCollectionSaveStatus } from '@/lib/document/documentStats';
import { formatMegapixels } from '@/lib/library/projectStats';
import { byteSizeText } from '@/lib/shell/byteFormat';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import { exactTimeText } from '@/lib/shell/timeFormat';
import type { DocumentSaveDestination } from '@/lib/document/documentTabs';
import type { Document } from '@/model/Document';
import { INFO_COPY as COPY } from './infoCopy';
import { fileTypeName, infoRows, type InfoSection } from './infoSheetModel';

export interface DocumentInfoSaving {
  readonly dirty: boolean;
  readonly savedProjectName: string | null;
  readonly savedProjectDestination: DocumentSaveDestination | null;
  readonly projectCollection: ProjectCollectionSaveStatus | null;
}

/** The open document's facts: the image itself, the file it was opened from, and where it is saved. */
export function documentInfoSections(document: Document, saving: DocumentInfoSaving): InfoSection[] {
  const profile = document.colorSettings.sourceProfile;
  // A placed picture names itself on its own layer; only the file the document was opened from belongs here.
  const opened = document.layers.flatMap(layer =>
    'sourceProvenance' in layer && layer.sourceProvenance?.importMode === 'open' ? [layer.sourceProvenance.original] : [])[0];
  const type = opened ? fileTypeName(opened.type, opened.name) : null;
  return [
    {
      title: COPY.sections.image,
      rows: infoRows([
        { label: COPY.name, value: document.name },
        { label: COPY.size, value: `${dimensionText(document.width, document.height)} · ${formatMegapixels(document.width * document.height)}` },
        { label: COPY.resolution, value: `${formatDpi(document.dpi)} dpi` },
        { label: COPY.layers, value: countNoun(document.layers.length, 'layer') },
        { label: COPY.profile, value: profile.source === 'unmanaged' ? COPY.noProfile : profile.name },
      ]),
    },
    {
      title: COPY.sections.openedFrom,
      rows: opened ? infoRows([
        { label: COPY.fileName, value: opened.name },
        type !== null && { label: COPY.type, value: type },
        { label: COPY.fileSize, value: byteSizeText(opened.byteSize) },
        opened.lastModified !== null && opened.lastModified > 0 && { label: COPY.modified, value: exactTimeText(opened.lastModified) },
      ]) : [],
      note: opened ? undefined : COPY.noOpenedFile,
    },
    {
      title: COPY.sections.saving,
      rows: infoRows([
        saving.projectCollection !== null && saving.projectCollection.state !== 'detached'
          && { label: COPY.project, value: saving.projectCollection.projectName },
        { label: COPY.status, value: documentSaveStatusText(document, saving.dirty, saving.savedProjectName, saving.savedProjectDestination, saving.projectCollection) },
      ]),
    },
  ];
}
