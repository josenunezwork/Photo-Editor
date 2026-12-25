import type { Document } from '@/model/Document';

export const everyLayerHidden = ({ layers }: Pick<Document, 'layers'>): boolean =>
  layers.length > 0 && layers.every((layer) => (layer.parentId ?? null) !== null || !layer.visible);

export const QUICK_EXPORT_COPY = {
  preparing: 'Preparing export…',
  cancel: 'Cancel',
  canceled: 'Export canceled.',
  openSettings: 'Open Export',
  saveAs: { png: 'Save as PNG', jpeg: 'Save as JPEG' },
  failed: 'The export could not finish. Your photo is unchanged. Check your downloads, then try again or open Export to review the settings.',
};
