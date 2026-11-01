export const GENERAL_IMAGE_METHOD_LOCALIZATION_COPY = {
  title: 'Target Localization',
  meaning: 'This method finds its target again on each original photo. A target from one photo is never carried to another.',
  preparedReference: 'This method uses one required reference for its Python edit and independent model review. SAM locates the target on the source photo only; it does not segment the reference.',
  canonicalReference: 'An ordinary task prepares the reference as a canonical PNG from its admitted pixels. Its original file may use another supported format. Collections require their fixed original PNG.',
  referenceReview: 'A different reference needs fresh reviewed evidence for this method. Stored target or review history does not supply a current preparation.',
  query: 'Target description',
  matches: { 'exactly-one': 'Requires exactly one complete target', 'all-complete': 'Uses every complete target, up to four' },
  target: { inside: 'Edits inside the located target', outside: 'Edits outside the located target, within the permitted editing area' },
  model: 'Localization model',
  checkpoint: 'Model checkpoint',
  revision: 'Localization revision',
  inspect: 'Inspect Localization Details',
} as const;
