import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import { arrowText } from '@/lib/shell/copyFormat';

/**
 * Words of Photo Info and Document Info. The privacy lines state what the export code does. Every image encoder starts
 * from pixels, so no source metadata reaches those files. A photo's own Export button (`projectEditExportFile`,
 * "originals"), the Project panel's export (`ProjectPanel.tsx`) and a project backup (`projectArchive.ts`) hand over a
 * linked file's own bytes instead, so a linked photo is never promised a clean copy there.
 */
export const INFO_COPY = {
  photo: 'Photo Info',
  document: 'Document Info',
  close: 'Close',
  copyAll: 'Copy All',
  copied: 'Copied',
  copyFailed: 'Couldn’t copy',
  copyRow: (label: string) => `Copy ${label}`,
  rowCopied: (label: string) => `${label} copied`,
  sections: { file: 'File', camera: 'Camera', project: 'Project', versions: 'Saved versions', image: 'Image', openedFrom: 'Opened from', saving: 'Saving' },
  name: 'Name', fileName: 'File name', type: 'Type', size: 'Size', fileSize: 'File size', modified: 'Modified', where: 'Where',
  layers: 'Layers', resolution: 'Resolution', profile: 'Color profile', dateTaken: 'Date taken', camera: 'Camera',
  project: 'Project', status: 'Status', flag: 'Flag', rating: 'Rating', product: 'Product', sku: 'SKU', added: 'Added', opened: 'Last opened', space: 'Space used',
  whereLinked: 'Linked file on this device',
  whereFolder: (path: string) => `Linked folder, ${path}`,
  whereSaved: 'Saved in the project on this device',
  whereElsewhere: 'On another device',
  noCamera: 'No date or camera was recorded.',
  noFileAccess: 'Open the photo to allow access to its file.',
  fileMissing: 'The linked file has moved or been deleted.',
  noVersions: 'No earlier versions.',
  noOpenedFile: 'Not opened from an image file.',
  noProfile: 'None, shown as sRGB',
  version: (position: number) => `Version ${position.toString()}`,
  original: 'Original',
  pinned: 'Pinned',
  privacy: {
    saved: 'Location isn’t read here. Exported photos leave out location and camera details.',
    linked: 'Location isn’t read here. Export Photos leaves it out. The Export button in Photo details, the Project panel’s export and project backups copy the linked file unchanged, including any location in it.',
    original: 'Location isn’t read here. Export Photos leaves it out. Exporting the original from Photo details copies that file unchanged, including any location in it.',
    document: `Location isn’t read here. ${arrowText('File', EXPORT_IMAGE_COPY.title)} leaves out location and camera details.`,
  },
} as const;
