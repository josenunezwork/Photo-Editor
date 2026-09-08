export const docsScreenshotManualHomes = [
  { name: 'agent-run-local-preview.jpg', manual: 'docs/manual/agent-run.md' },
  { name: 'agent-run-local-proposal-review.jpg', manual: 'docs/manual/agent-run.md' },
  { name: 'ask-checked-draft.jpg', manual: 'docs/manual/ask.md' },
  { name: 'command-center.jpg', manual: 'docs/manual/shortcuts-and-command-palette.md' },
  { name: 'essentials-workspace.jpg', manual: 'docs/manual/overview.md' },
  { name: 'export-for-web.jpg', manual: 'docs/manual/saving-and-export.md' },
  { name: 'history-scrubber.jpg', manual: 'docs/manual/history-and-undo.md' },
  { name: 'non-destructive-adjustment.jpg', manual: 'docs/manual/adjustments.md' },
  { name: 'pixel-provenance.jpg', manual: 'docs/manual/provenance-inspector.md' },
  { name: 'preferences.jpg', manual: 'docs/manual/preferences-and-shell.md' },
  { name: 'pro-workspace.jpg', manual: 'docs/manual/layers.md' },
  { name: 'project-detail.jpg', manual: 'docs/manual/project-hub.md' },
  { name: 'project-hub.jpg', manual: 'docs/manual/project-hub.md' },
] as const;

export type CanonicalScreenshotName = (typeof docsScreenshotManualHomes)[number]['name'];

export const canonicalScreenshotNames: readonly CanonicalScreenshotName[] = docsScreenshotManualHomes
  .map(({ name }) => name);
