import type { CleanPageMode } from '@/lib/pixelOps/pageClean';
import type { PageMatchedShape, PageShapePreset } from '@/lib/pixelOps/pageGeometry';

/** Plain words for Image ▸ Repair & Detail ▸ Clean Up a Page…. */
export const CLEAN_PAGE_COPY = {
  title: 'Clean Up a Page',
  menuLabel: 'Clean Up a Page…',
  historyLabel: 'Clean Up a Page',
  layerBaseName: 'Cleaned Page',

  styleLabel: 'Look',
  modes: [
    { value: 'color' as CleanPageMode, label: 'Color' },
    { value: 'gray' as CleanPageMode, label: 'Gray' },
    { value: 'bw' as CleanPageMode, label: 'Black on White' },
    { value: 'photo' as CleanPageMode, label: 'Photo' },
  ],

  shapeLabel: 'Shape',
  shapes: [
    { value: 'auto' as PageShapePreset, label: 'Auto' },
    { value: 'a4' as PageShapePreset, label: 'A4' },
    { value: 'letter' as PageShapePreset, label: 'Letter' },
    { value: 'card' as PageShapePreset, label: 'Card' },
  ],
  shapeName(matched: PageMatchedShape): string {
    if (matched === 'a4') return 'A4';
    if (matched === 'letter') return 'Letter';
    if (matched === 'card') return 'Card';
    return 'Custom';
  },

  sourceHeading: 'Corners',
  resultHeading: 'Cleaned page',
  findCorners: 'Find corners',
  fullPhoto: 'Full photo',
  zoomActual: '100%',
  zoomFit: 'Fit',
  cornerNames: ['Top left corner', 'Top right corner', 'Bottom right corner', 'Bottom left corner'] as const,
  magnifierLabel: 'Zoomed corner',

  pagesLabel: 'Pages',
  openPageBadge: 'Open photo',
  addPage: 'Add a Page…',
  removePage: (index: number) => `Remove page ${(index + 1).toString()}`,
  moveEarlier: (index: number) => `Move page ${(index + 1).toString()} earlier`,
  moveLater: (index: number) => `Move page ${(index + 1).toString()} later`,
  pageNumber: (index: number) => `Page ${(index + 1).toString()}`,
  reorderHint: 'Drag pages to change their order in the PDF.',

  pdfPaperLabel: 'PDF paper',
  pdfPapers: [
    { value: 'a4' as const, label: 'A4' },
    { value: 'letter' as const, label: 'Letter' },
  ],
  savePdf: 'Save as PDF',
  savingPdf: 'Saving PDF…',
  keep: 'Keep',
  keepOpenPhoto: 'Keep Open Photo',
  keeping: 'Cleaning…',
  cancel: 'Cancel',

  loadingOpen: 'Reading photo…',
  addingPages: (done: number, total: number) => (
    total > 1 ? `Adding page ${done.toString()} of ${total.toString()}…` : 'Adding page…'
  ),
  buildingPdfPage: (index: number, total: number) => (
    total > 1 ? `Preparing page ${index.toString()} of ${total.toString()}…` : 'Preparing PDF…'
  ),
  writingPdf: 'Writing PDF…',
  keepingPage: 'Preparing full-size page…',

  noPhoto: 'Could not read the open photo.',
  noCornersFound: 'Could not find the paper edges. Drag the four corners to frame the page.',
  addFailed: 'Could not read that photo.',
  documentChanged: 'The open photo changed while the page was being cleaned. Nothing was added.',
  busyEdit: 'Finish the current edit on the canvas first.',
  rendererUnavailable: 'The photo canvas is not ready yet.',
  installFailed: 'Could not add the cleaned page layer.',
  pdfFailed: 'Could not save the PDF.',
  pdfSaved: (count: number) => (count === 1 ? 'Saved 1 page as PDF.' : `Saved ${count.toString()} pages as PDF.`),
} as const;
