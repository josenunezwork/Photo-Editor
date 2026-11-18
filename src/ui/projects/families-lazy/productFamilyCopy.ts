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
  findingSummary: (count: number) => `${countNoun(count, 'product family', 'product families')} where variants differ in size or position`,
  makeConsistent: 'Make These Consistent…',
  makeFamilyConsistentLabel: (familyLabel: string) => `Make ${familyLabel} consistent`,
  jumpToFamilyLabel: (familyLabel: string) => `Show ${familyLabel}`,
  notThisProduct: 'Not this product',
  notThisProductLabel: (title: string) => `Not this product: ${title}`,
  moveTo: 'Move to…',
  movePhotoLabel: (title: string) => `Move ${title} to a product family`,
  moveToFamily: (familyLabel: string) => familyLabel,
  moveToLoose: 'Not grouped',
  newFamilyWith: (otherTitle: string) => `Group with ${otherTitle}`,
  groupAutomatically: 'Group Automatically',
  groupFamilyAutomaticallyLabel: (familyLabel: string) => `Group Automatically: ${familyLabel}`,
  looseTitle: 'Not grouped',
  looseHint: 'Drag a photo onto a product row above, or drag a variant here when it is a separate item.',
  dropOnFamilyHint: 'Drop here to include in this product',
  dropOnLooseHint: 'Drop here to leave ungrouped',
  framingSizeAndPosition: 'Product size and position vary across variants',
  framingSize: 'Product size varies across variants',
  framingPosition: 'Product position shifts across variants',
  framingProportions: 'Photo proportions differ across variants',
  savedCorrection: 'Product grouping updated.',
  undoneCorrection: 'Product grouping undone.',
  failedCorrection: 'The product grouping could not be saved. Try again.',
  undo: 'Undo',
} as const;
