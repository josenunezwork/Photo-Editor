import { APP_NAME } from '@/lib/brand';

export const COPY = {
  title: 'Client Photo Review', brand: APP_NAME,
  intro: 'Review each photo, then download your decisions and return that JSON file to your operator.',
  previewNotice: 'Lower-resolution proofs, at most 960 px on the longest side. Transparent areas appear on white. These previews are for selection, not full-resolution or colour-critical approval.',
  privacy: 'Offline review. Nothing is sent automatically. Download a JSON checkpoint before closing; browser storage is not used.',
  filter: 'Show photos', all: 'All photos', undecided: 'Undecided', approve: 'Approve', revise: 'Needs changes', reject: 'Reject',
  downloadCheckpoint: 'Download Checkpoint', refresh: 'Refresh Filter',
  retained: 'Finish your note here, then refresh the filter to update the visible photos.',
  download: 'Download Decisions', load: 'Load Decisions', note: 'Revision note (optional, up to 2,000 characters)',
  zoom: 'View larger proof', close: 'Close Proof', zoomTitle: 'Photo Proof',
  unsaved: 'Changes are in this tab only. Download a checkpoint to keep them.',
  initial: 'Every photo starts Undecided. Download a checkpoint to keep your decisions.',
  requested: 'Download requested. Check your Downloads folder, then return the JSON file. This page cannot confirm that it was saved or sent.',
  loaded: 'Decisions loaded for this edition. Download again after further changes.',
  invalid: 'Could not load this file. Use a complete, unchanged decision file from this exact proof edition. Your current edits are intact.',
  replace: 'Loading replaces the decisions in this tab. Download a checkpoint first if you need to keep them. Continue?',
  failedDownload: 'The download could not be started. Keep this tab open and try again.',
  unavailable: 'If photo cards do not appear, this proof cannot be reviewed. Ask your operator for a verified copy.',
  empty: 'No photos match this filter.', shown: 'Shown', progress: 'Review progress',
  preview: 'Preview', edition: 'Edition',
} as const;
export function countNoun(count: number, singular: string, plural = singular + 's'): string {
  return `${count} ${count === 1 ? singular : plural}`;
}
export function dimensionText(width: number, height: number): string { return `${width} × ${height} px`; }

export const USAGE = `studio:proof prepare [--retouch] --input APPROVED_FOLDER --out NEW_PROOF_ROOT
studio:proof collect --proof PROOF_ROOT --decisions RETURNED.json --input ORIGINALS --out NEW_COLLECTION_ROOT
studio:proof verify --proof PROOF_ROOT --input ORIGINALS [--collection COLLECTION_ROOT]
Send only PROOF_ROOT/client/. Open client/index.html offline. Return the downloaded decisions-<edition>.json.
All output directories must be new. See docs/CLIENT_SELECTS.md.`;
export const CLI_COPY = {
  prepared: (count: number, edition: string): string => `Prepared ${countNoun(count, 'photo')}. Send only the client/ subfolder. Edition: ${edition}`,
  collected: (approved: number, pending: number): string => `Collected ${countNoun(approved, 'approved original')}; ${countNoun(pending, 'undecided photo')} remain pending.`,
  verified: (count: number, collection: boolean): string => `Verified ${countNoun(count, 'photo')} and ${collection ? 'the collection' : 'the proof'}.`,
};
