export const GENERAL_IMAGE_METHOD_LOCALIZATION_COPY = {
  title: 'Target Localization',
  meaning: 'This method finds its target again on each original photo. A target from one photo is never carried to another.',
  query: 'Target description',
  matches: { 'exactly-one': 'Requires exactly one complete target', 'all-complete': 'Uses every complete target, up to four' },
  target: { inside: 'Edits inside the located target', outside: 'Edits outside the located target, within the permitted editing area' },
  model: 'Localization model',
  checkpoint: 'Model checkpoint',
  revision: 'Localization revision',
  inspect: 'Inspect Localization Details',
} as const;
