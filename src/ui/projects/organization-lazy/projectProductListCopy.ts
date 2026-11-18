import {
  MAX_PRODUCT_CSV_ROWS,
  type ProductListCandidate,
  type ProductListParseErrorReason,
} from '@/lib/library/organization-lazy/productListMatch';
import { countNoun } from '@/lib/shell/copyFormat';

export const PROJECT_PRODUCT_LIST_COPY = Object.freeze({
  menuLabel: 'Match to a Product List…',
  menuDetail: 'Match photos to SKUs and titles from a shop CSV on this device',
  needsPhotos: 'Add photos before matching a product list',
  title: 'Match to a Product List',
  description:
    'Choose a product CSV from your device (such as a Shopify product export). Everything stays on this device, and nothing is saved until you confirm.',
  localStorageNote:
    'Product details stay on this device and are not included in Cloud backup or an exported project file.',
  chooseFile: 'Choose CSV File…',
  chooseAnotherFile: 'Choose Another CSV…',
  dropHint: 'Or drop a .csv file here',
  reading: (percent: number) => `Reading product list (${percent.toString()}%)…`,
  matching: 'Matching photos to products on this device…',
  stop: 'Stop',
  cancel: 'Cancel',
  saving: 'Saving…',
  noPreview: 'No preview',
  fileSummary: (fileName: string, productCount: number, capped: boolean) =>
    `${fileName} · ${countNoun(productCount, 'product')} in list${capped ? ` (first ${countNoun(MAX_PRODUCT_CSV_ROWS, 'row')} read)` : ''}`,
  matchedHeading: (count: number) => `Matched (${count.toString()})`,
  containedSkuHeading: (count: number) => `SKU contained in the name (${count.toString()})`,
  containedSkuHint: 'Scan these filename matches and tick the ones to save.',
  includeMatchLabel: (photoTitle: string, code: string) => `Save match “${code}” for “${photoTitle}”`,
  selectAllMatches: 'Select All',
  clearAllMatches: 'Clear All',
  ambiguousHeading: (count: number) => `Needs a choice (${count.toString()})`,
  ambiguousHint: 'Choose which product belongs to each photo below, or leave it unmatched.',
  unmatchedHeading: (count: number) => `No product found (${count.toString()})`,
  absentHeading: (count: number) => `${countNoun(count, 'product')} in this list had no matching photo`,
  pickLabel: (photoTitle: string) => `Product for “${photoTitle}”`,
  pickPlaceholder: 'Choose a product…',
  skipPhoto: 'Leave unmatched',
  imageOrderBadge: (position: number) => `Photo ${position.toString()}`,
  showMore: (shown: number, total: number) => `Showing ${shown.toString()} of ${total.toString()} — Show All`,
  confirmSave: (count: number) =>
    count > 0 ? `Save ${countNoun(count, 'Match', 'Matches')}` : 'Save Matches',
  savedNotice: (count: number) => `Saved product details on ${countNoun(count, 'photo')}.`,
  undoneNotice: 'Restored earlier product details.',
  nothingToUndo: 'Nothing to undo: those photos changed since.',
  saveConflict: 'This project changed while you were reviewing. Reopen Match to a Product List to check again.',
  saveFailed: 'Could not save the matched product details.',
  undoFailed: 'Could not undo the product details change.',
  undo: 'Undo',
  dismiss: 'Dismiss',
});

export function productListParseErrorMessage(reason: ProductListParseErrorReason): string {
  switch (reason) {
    case 'empty-file':
      return 'That file is empty. Choose a CSV file exported from your shop.';
    case 'file-too-large':
      return 'That file is larger than 32 MB. Export just the products for this catalogue and try again.';
    case 'aborted':
      return 'Stopped reading the product list.';
    case 'not-product-list':
      return 'This file does not look like a product list. Choose a CSV with columns such as Variant SKU, SKU, or Handle.';
  }
}

export function formatCandidateOptionLabel(candidate: ProductListCandidate): string {
  const code = candidate.sku ?? candidate.handle ?? '';
  if (candidate.title && candidate.title !== code) {
    return `${code} — ${candidate.title}`;
  }
  return code || candidate.title || 'Product';
}
