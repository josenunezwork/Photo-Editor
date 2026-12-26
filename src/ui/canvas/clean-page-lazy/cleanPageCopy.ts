import type { PdfSheet } from '@/lib/export/pdf';
import type { CleanPageMode } from '@/lib/pixelOps/pageClean';
import type { PageMatchedShape } from '@/lib/pixelOps/pageGeometry';

const SHAPE_NAMES: Record<Exclude<PageMatchedShape, null>, string> = { a4: 'A4', letter: 'Letter', card: 'Card' };
const MODES: readonly { readonly value: CleanPageMode; readonly label: string }[] = [
  { value: 'color', label: 'Color' },
  { value: 'gray', label: 'Gray' },
  { value: 'bw', label: 'Black on White' },
  { value: 'photo', label: 'Photo' },
];
const PAPERS: readonly { readonly value: PdfSheet; readonly label: string }[] = [
  { value: 'a4', label: 'A4' },
  { value: 'letter', label: 'Letter' },
];

/** Plain words for Image ▸ Repair & Detail ▸ Clean Up a Page…. */
export const CLEAN_PAGE_COPY = {
  title: 'Clean Up a Page',
  historyLabel: 'Clean Up a Page',
  layerBaseName: 'Cleaned Page',

  styleLabel: 'Look',
  modes: MODES,
  shapeName: (matched: Exclude<PageMatchedShape, null>) => SHAPE_NAMES[matched],

  sourceHeading: 'Corners',
  resultHeading: 'Cleaned page',
  findCorners: 'Find Corners',
  fullPhoto: 'Whole Photo',
  zoomGroup: 'Preview zoom',
  zooms: [{ value: 'fit', label: 'Fit' }, { value: 'actual', label: '100%' }],
  cornerNames: ['Top left corner', 'Top right corner', 'Bottom right corner', 'Bottom left corner'] as const,
  magnifierLabel: 'Zoomed corner',

  pagesLabel: 'Pages',
  openPageBadge: 'Open photo',
  addPage: 'Add a Page…',
  removePage: (index: number) => `Remove page ${(index + 1).toString()}`,
  pageNumber: (index: number) => `Page ${(index + 1).toString()}`,
  pageCount: (count: number) => `${count.toString()} pages`,
  reorderHint: 'Drag to change the order',

  pdfPaperLabel: 'PDF paper',
  pdfPapers: PAPERS,
  savePdf: 'Save as PDF',
  savingPdf: 'Saving PDF…',
  keep: 'Keep',
  keepPage: (index: number) => `Keep Page ${(index + 1).toString()}`,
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
  noCornersFound: 'No paper edges found. Drag the four corners to the page.',
  addFailed: 'Could not read that photo.',
  documentChanged: 'The photo changed while the page was being cleaned. Nothing was added.',
  busyEdit: 'Finish the edit on the canvas first.',
  rendererUnavailable: 'The photo is not ready yet. Try again in a moment.',
  installFailed: 'Could not add the page.',
  pdfFailed: 'Could not save the PDF.',
  pdfSaved: (count: number) => (count === 1 ? 'Saved 1 page as PDF.' : `Saved ${count.toString()} pages as PDF.`),
} as const;
