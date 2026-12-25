// The pictures of the manual and the page each one stands in. `npm run docs:pictures` takes them (scripts/docs-pictures);
// `npm run docs:check` holds the folder to this list.

interface DocsPicture {
  readonly name: `${string}.webp`;
  readonly manual: `docs/${string}.md`;
  /** An animated picture: only where a still one cannot explain it. */
  readonly moves?: true;
}

export const docsScreenshotManualHomes = [
  { name: 'adjustments-curves.webp', manual: 'docs/manual/adjustments.md' },
  { name: 'adjustments-slider.webp', manual: 'docs/manual/adjustments.md', moves: true },
  { name: 'ask-recolor.webp', manual: 'docs/manual/ask.md', moves: true },
  { name: 'automation-samples.webp', manual: 'docs/manual/automations.md' },
  { name: 'before-and-after.webp', manual: 'docs/manual/canvas-and-view.md' },
  { name: 'color-picker.webp', manual: 'docs/manual/color-management.md' },
  { name: 'crop.webp', manual: 'docs/manual/transform-and-crop.md' },
  { name: 'export.webp', manual: 'docs/manual/saving-and-export.md' },
  { name: 'filters-all.webp', manual: 'docs/manual/filters.md' },
  { name: 'history-panel.webp', manual: 'docs/manual/history-and-undo.md' },
  { name: 'layers-mask.webp', manual: 'docs/manual/layers.md', moves: true },
  { name: 'layers-panel.webp', manual: 'docs/manual/layers.md' },
  { name: 'layers-put-behind.webp', manual: 'docs/manual/layers.md' },
  { name: 'looks-grid.webp', manual: 'docs/manual/presets-and-looks.md' },
  { name: 'overview-window.webp', manual: 'docs/manual/overview.md' },
  { name: 'painting-heal.webp', manual: 'docs/manual/painting.md' },
  { name: 'painting-specks.webp', manual: 'docs/manual/painting.md' },
  { name: 'pixel-provenance.webp', manual: 'docs/manual/provenance-inspector.md' },
  { name: 'preferences.webp', manual: 'docs/manual/preferences-and-shell.md' },
  { name: 'project-photos.webp', manual: 'docs/manual/project-hub.md' },
  { name: 'projects.webp', manual: 'docs/manual/project-hub.md' },
  { name: 'search-commands.webp', manual: 'docs/manual/shortcuts-and-command-palette.md' },
  { name: 'selections-cut-out.webp', manual: 'docs/manual/selections.md', moves: true },
  { name: 'selections-refine-edge.webp', manual: 'docs/manual/selections.md' },
  { name: 'selections-subject.webp', manual: 'docs/manual/selections.md' },
  { name: 'shop-ready-one.webp', manual: 'docs/manual/common-workflows.md' },
  { name: 'shop-ready.webp', manual: 'docs/manual/project-hub.md' },
  { name: 'sizes.webp', manual: 'docs/manual/transform-and-crop.md' },
  { name: 'start-page.webp', manual: 'docs/manual/documents-and-files.md' },
  { name: 'text-styles.webp', manual: 'docs/manual/text-and-vector.md' },
] as const satisfies readonly DocsPicture[];

export type CanonicalScreenshotName = (typeof docsScreenshotManualHomes)[number]['name'];

export const canonicalScreenshotNames: readonly CanonicalScreenshotName[] = docsScreenshotManualHomes
  .map(({ name }) => name);

/** Twice as wide as a page shows it, so it is sharp on a dense screen. */
export const STILL_PICTURE = { width: 1600, height: 1000, maxBytes: 150_000 } as const;
export const MOVING_PICTURE = { width: 1280, height: 800, maxBytes: 700_000 } as const;
