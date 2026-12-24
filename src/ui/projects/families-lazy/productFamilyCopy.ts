import { countNoun, countText } from '@/lib/shell/copyFormat';

export const PRODUCT_FAMILY_COPY = {
  regionLabel: 'Photos grouped by product',
  /** `filtered` says a filter hides photos, so products this cannot see may exist; `empty` counts listed products no photo is in yet: they are products, with nothing here to show. */
  summary: (familyCount: number, photoCount: number, looseCount: number, filtered = false, empty = 0) => (
    empty > 0
      ? [`${countNoun(familyCount + empty, 'product')} (${countNoun(photoCount, 'photo')})`, `${countText(empty)} with no photos yet`, looseCount > 0 ? `${countNoun(looseCount, 'photo')} not grouped` : null].filter(Boolean).join(' · ')
    : familyCount === 0
      ? filtered ? `${countNoun(looseCount, 'photo')} not grouped` : `${countNoun(looseCount, 'photo')} not grouped · No shared products found yet`
      : looseCount === 0
        ? `${countNoun(familyCount, 'product')} (${countNoun(photoCount, 'photo')})`
        : `${countNoun(familyCount, 'product')} (${countNoun(photoCount, 'photo')}) · ${countNoun(looseCount, 'photo')} not grouped`
  ),
  /** Beside a product's name; a filter can hide some of its photos. */
  productPhotos: (shown: number, all: number) => shown === all ? countNoun(all, 'photo') : `${countText(shown)} of ${countNoun(all, 'photo')}`,
  scanning: (done: number, total: number) => `Checking product shapes (${countText(done)} of ${countText(total)})…`,
  findingTitle: 'Same product, framed differently',
  findingSummary: (count: number) => `${countNoun(count, 'product')} with different size or position`,
  allFindings: (count: number) => `Show All ${count.toString()}`,
  fewerFindings: 'Show Fewer',
  makeConsistent: 'Make These Consistent…',
  makeFamilyConsistentLabel: (familyLabel: string) => `Make These Consistent: ${familyLabel}`,
  selectAll: 'Select All',
  deselectAll: 'Deselect All',
  selectGroupLabel: (groupLabel: string) => `Select All: ${groupLabel}`,
  deselectGroupLabel: (groupLabel: string) => `Deselect All: ${groupLabel}`,
  jumpToFamilyLabel: (familyLabel: string) => `Show ${familyLabel}`,
  notThisProduct: 'Not This Product',
  moveTo: 'Move to',
  moveToFamily: (familyLabel: string) => familyLabel,
  moveToLoose: 'Not grouped',
  newFamilyWith: (otherTitle: string) => `Group with ${otherTitle}`,
  groupAutomatically: 'Group Automatically',
  photosIn: (groupLabel: string) => `Photos in ${groupLabel}`,
  collapse: 'Collapse',
  expand: 'Expand',
  collapseProducts: 'Collapse Products',
  expandProducts: 'Expand Products',
  rename: 'Rename Product',
  nameField: 'Product name',
  groupActions: (familyLabel: string) => `Product actions: ${familyLabel}`,
  mergeInto: 'Merge into',
  ungroup: 'Ungroup Photos',
  newProduct: 'New Product',
  moveManyTo: (count: number) => `Move ${countNoun(count, 'photo')} to`,
  groupManyAutomatically: (count: number) => `Group ${countNoun(count, 'photo')} Automatically`,
  dragCount: (count: number) => countNoun(count, 'photo'),
  dropOnNew: (count: number) => `Drop here to make a new product from ${countNoun(count, 'photo')}`,
  dropOnPhoto: 'Drop to make a product',
  newProductNeedsTwo: 'Select two or more photos to make a product.',
  movedTo: (count: number, familyLabel: string) => `${countNoun(count, 'photo')} moved to ${familyLabel}.`,
  ungrouped: (count: number) => `${countNoun(count, 'photo')} no longer grouped.`,
  /** Follows the line about a move that left a product with one photo. */
  lastPhotoLeft: (familyLabel: string) => `${familyLabel} had one photo left, which is now not grouped.`,
  renamed: (familyLabel: string) => `Product renamed to ${familyLabel}.`,
  /** The count is every photo the merge moved, those a filter hides included. */
  merged: (familyLabel: string, count: number, targetLabel: string) => `${familyLabel} (${countNoun(count, 'photo')}) merged into ${targetLabel}.`,
  automaticAgain: (count: number) => `Automatic grouping is back for ${countNoun(count, 'photo')}.`,
  looseTitle: 'Not grouped',
  looseHint: 'Drag a photo onto a product to add it, or here to set it apart.',
  looseEmptyHint: 'Drag a photo onto another to start a product, or use its menu.',
  dropOnFamilyHint: 'Drop here to include in this product',
  /** Over the group the dragged photos came from, where a drop changes nothing. */
  alreadyInFamily: 'Already in this product',
  alreadyLoose: 'Already not grouped',
  dropOnLooseHint: 'Drop here to leave ungrouped',
  framingSizeAndPosition: 'Product size and position vary',
  framingSize: 'Product size varies',
  framingPosition: 'Product position shifts',
  framingProportions: 'Photo proportions differ',
  failedCorrection: 'Couldn’t save the grouping. Try again.',
  undo: 'Undo',
} as const;
