import { countNoun } from '@/lib/shell/copyFormat';

export const PRODUCT_FAMILY_COPY = {
  regionLabel: 'Photos grouped by product',
  summary: (familyCount: number, photoCount: number, looseCount: number) => (
    familyCount === 0
      ? `${countNoun(looseCount, 'photo')} not grouped · No shared product families found yet`
      : looseCount === 0
        ? `${countNoun(familyCount, 'product family', 'product families')} (${countNoun(photoCount, 'photo')})`
        : `${countNoun(familyCount, 'product family', 'product families')} (${countNoun(photoCount, 'photo')}) · ${countNoun(looseCount, 'photo')} not grouped`
  ),
  scanning: (done: number, total: number) => `Checking product shapes (${done.toString()} of ${total.toString()})…`,
  findingTitle: 'Same product, framed differently',
  findingSummary: (count: number) => `${countNoun(count, 'product family', 'product families')} with different size or position`,
  makeConsistent: 'Make These Consistent…',
  makeFamilyConsistentLabel: (familyLabel: string) => `Make These Consistent: ${familyLabel}`,
  jumpToFamilyLabel: (familyLabel: string) => `Show ${familyLabel}`,
  notThisProduct: 'Not This Product',
  moveTo: 'Move to',
  moveToFamily: (familyLabel: string) => familyLabel,
  moveToLoose: 'Not grouped',
  newFamilyWith: (otherTitle: string) => `Group with ${otherTitle}`,
  groupAutomatically: 'Group Automatically',
  groupFamilyAutomaticallyLabel: (familyLabel: string) => `Group Automatically: ${familyLabel}`,
  looseTitle: 'Not grouped',
  looseHint: 'Drag a photo onto a product above, or a variant here to set it apart.',
  looseEmptyHint: 'Drag a photo onto another to start a product, or use its menu.',
  dropOnFamilyHint: 'Drop here to include in this product',
  dropOnLooseHint: 'Drop here to leave ungrouped',
  framingSizeAndPosition: 'Product size and position vary',
  framingSize: 'Product size varies',
  framingPosition: 'Product position shifts',
  framingProportions: 'Photo proportions differ',
  savedCorrection: 'Product grouping updated.',
  undoneCorrection: 'Product grouping undone.',
  failedCorrection: 'Couldn’t save the grouping. Try again.',
  nothingToUndo: 'Nothing to undo: these photos were grouped again since.',
  undo: 'Undo',
} as const;
