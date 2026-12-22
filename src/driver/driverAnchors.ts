/**
 * The driver's anchor catalogue: stable names for the controls a scripted take needs, so a copy change
 * does not break the take. Each name maps to one CSS selector.
 *
 * A selector prefers an attribute the app already writes and that is not copy (`data-*`, an element id).
 * Where none existed, the owning component carries a `data-testid` named `drive-<area>-<thing>`; the
 * attribute changes nothing the person sees. An entry marked `fragile: true` can only be reached by its
 * accessible name, which is copy: it may break when the words change, and it is exempt from the source
 * check in `driverAnchors.test.ts`.
 *
 * Several elements can match one anchor (one grid per Review section, one card per photo). `locate`
 * returns the first in document order.
 *
 * Plain data only: this file is read by a test and by `parts/locate.part.ts`, and imports nothing.
 */

export interface DriverAnchorEntry {
  readonly selector: string;
  readonly note: string;
  /** Reached by accessible name (copy) because no stable attribute exists yet. */
  readonly fragile?: true;
}

export const DRIVER_ANCHORS = {
  // Ask
  'ask-composer': { selector: 'textarea[data-ask-composer="true"]', note: 'The Ask text box.' },
  'ask-send': { selector: '[data-testid="drive-ask-send"]', note: 'The Ask send button (disabled until there are words).' },
  'ask-starter': { selector: '[data-ask-job-row]', note: 'A starter row in Ask; the first one in the document.' },
  'ask-keep-bar': { selector: '[data-ask-keep="bar"]', note: 'Keep on the draft bar over the photo, once Ask has a draft.' },
  'ask-point-tool': { selector: '[data-ask-area-tool="point"]', note: 'Ask Point, which marks an object.' },
  'ask-brush-tool': { selector: '[data-ask-area-tool="brush"]', note: 'Ask Brush, which marks an area.' },

  // Editor
  'editor-canvas': { selector: '#canvas-workspace', note: 'The workspace the photo is drawn in.' },
  'editor-document-ready': { selector: '[data-document-state="ready"]', note: 'The status bar once a photo is open.' },
  'layers-panel': { selector: '[data-testid="drive-layers-panel"]', note: 'The Layers panel body.' },
  'layers-add': { selector: '[data-testid="drive-layers-add"]', note: 'The add-layer button in the Layers footer (absent with no photo open).' },
  'history-record': { selector: '[data-testid="drive-history-record"]', note: 'Record in History, before a recording starts.' },
  'automation-sheet': { selector: '[role="dialog"]:has(input[aria-label="Name"])', note: 'The recorded-automation sheet, once Stop opens it; found by its Name field because the sheet file is being redesigned elsewhere.', fragile: true },
  'inspector-effects-header': { selector: '[data-inspector-effects-header]', note: 'The Adjust panel row above the effects list.' },
  'inspector-add': { selector: '[data-inspector-effects-header] [aria-haspopup="dialog"]', note: 'The Add button that opens the effects picker; reached by the Radix popover attribute, which src does not write.', fragile: true },
  'inspector-search': { selector: 'input[aria-label="Search adjustments"]', note: 'Adjust panel search for filters and adjustments.', fragile: true },

  // Hub and projects
  'hub-nav': { selector: '[data-hub-nav]', note: 'A hub rail section button (absent in the compact rail); the first one in the document.' },
  'hub-try-samples': { selector: 'button[aria-label="Try a Sample Project"]', note: 'The hub button that opens the sample project.', fragile: true },
  'project-grid': { selector: '[data-project-grid]', note: 'The grid of project cards on the projects screen.' },
  'project-card': { selector: '[data-project-card-wrap]', note: 'A project card; the first one in the document.' },
  'project-detail': { selector: '[data-project-detail]', note: 'The open project screen.' },
  'project-detail-back': { selector: '[data-project-detail-back]', note: 'Back from the open project.' },
  'project-options': { selector: '[data-project-options-trigger]', note: 'The Project options menu trigger.' },
  'catalogue-look-proposal': { selector: '[data-catalogue-look-proposal]', note: 'The look proposal; its value says preparing, ready, starting or stuck.' },
  'look-model-question': { selector: '[data-object-model-ask="ask"]', note: 'The line that asks before the look model downloads, while nobody has answered it.' },

  // Review
  'automation-job': { selector: '[data-automation-job]', note: 'A job row in the Automation jobs dialog; the first one in the document.' },
  'automation-job-more': { selector: '[data-automation-job] details[data-automation-job-more] > summary', note: 'More on the first job row, which holds its report and files.' },
  'automation-job-report': { selector: '[data-automation-artifact="report"]', note: 'The run report inside the files list.' },
  'automation-job-files': { selector: '[data-automation-artifact-heading]', note: 'The report and files list inside More on a job row.' },
  'review': { selector: '[data-project-method-review]', note: 'The Review screen of a project run.' },
  'review-grid': { selector: '[data-testid="drive-review-grid"]', note: 'The first photo grid in Review (one per section); its tiles are cards.' },
  'review-card': { selector: '[data-project-method-result]', note: 'A result card; the first one in the document.' },
  'review-card-ready': { selector: '[data-project-method-result-state="changed"]', note: 'A Ready result card.' },
  'review-storefront-toggle': { selector: '[data-testid="drive-review-storefront-toggle"]', note: 'The Storefront Grid toggle of the first section.' },
  'review-sort-most-different': { selector: '[data-project-method-most-different]', note: 'Most different first, shown once Storefront Grid is on.' },
  'review-hold': { selector: '[data-testid="drive-review-hold"]', note: 'Hold on the first Ready card of a finished run.' },
} as const satisfies Record<string, DriverAnchorEntry>;

export type DriverAnchorId = keyof typeof DRIVER_ANCHORS;

/** The selector for an anchor name, or null for a name the catalogue does not have. */
export function driverAnchorSelector(id: string): string | null {
  return Object.prototype.hasOwnProperty.call(DRIVER_ANCHORS, id) ? DRIVER_ANCHORS[id as DriverAnchorId].selector : null;
}

export function driverAnchorIds(): readonly DriverAnchorId[] {
  return Object.keys(DRIVER_ANCHORS) as DriverAnchorId[];
}
