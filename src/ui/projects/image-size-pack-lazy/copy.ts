import { formatBytes } from '@/lib/document/documentStats';
import { LIMITS } from '@/lib/export/pngSizePack/contract';
import { arrowText, countNoun, countText, dimensionText } from '@/lib/shell/copyFormat';
/** Where any number of photos, camera files among them, is made in sizes a person sets. */
const PROJECT_WAY = `import them as a project and use ${arrowText('Project options', 'Destinations')}`;
export const COPY = {
  scope: 'Plain PNG and standard JPEG photos with no transparency, color profile or extra metadata. Anything else is skipped and left unchanged.',
  choose: 'Choose Photos…', replace: 'Replace…', targets: 'Sizes', add: 'Add Size', sizeLimit: `You can prepare up to ${countNoun(LIMITS.targets, 'size')} at once.`,
  name: 'Name', width: 'Width (px)', height: 'Height (px)', srgb: 'These photos have no color profile; treat them as standard (sRGB) color.', srgbLabel: 'Standard color (sRGB)',
  dropHint: 'Drop PNG or JPEG photos here', removeSize: (index: number) => `Remove Size ${index + 1}`, sizeGroup: (index: number) => `Size ${index + 1}`,
  prepare: (sizes: number) => `Prepare ${countNoun(sizes, 'Size')}`,
  prepareToFolder: 'Prepare & Save to Folder…',
  stop: 'Stop', fit: 'Fit', native: '100%', previewSize: 'Preview size', preview: 'Output preview', previewAction: 'Preview',
  results: 'Sized copies', photo: (index: number) => `Photo ${index + 1}`,
  pending: 'Waiting', held: 'Not made',
  sourceDetails: 'Show photos', formatDetails: 'Which photos work',
  setupLocked: 'Stop to change photos or sizes.',
  selectionHint: 'Your sized copies appear here.',
  selectionReadyHint: 'Choose the copies to save.',
  streamDoneHint: 'Saved to your chosen folder as each copy was made.',
  noneReady: 'None of these sizes could be made.',
  allReady: (count: number) => `Select All (${count})`, clearSelection: 'Clear Selection',
  selectOutput: (filename: string) => `Select ${filename}`, inspect: (filename: string) => `Preview ${filename}`,
  counts: (ready: number, held: number) => `${countNoun(ready, 'copy', 'copies')} ready${held ? ` · ${countText(held)} not made` : ''}`,
  savedDirectly: (saved: number, held: number) => `${countNoun(saved, 'copy', 'copies')} saved to folder${held ? ` · ${countText(held)} not made` : ''}`,
  plan: (copies: number, room = copies) => room < copies
    ? `Makes up to ${countText(room)} of ${countNoun(copies, 'copy', 'copies')}: there is no room for more at once here. For all of them: ${PROJECT_WAY}.`
    : `Makes ${countNoun(copies, 'copy', 'copies')}.`,
  planStream: (copies: number, room: number) => `Prepare holds up to ${countText(room)} of ${countNoun(copies, 'copy', 'copies')} in memory. Prepare & Save to Folder writes all ${countText(copies)} as they are made.`,
  preparing: 'Preparing sizes',
  invalidTargets: 'Correct the highlighted size fields before preparing.',
  targetErrors: { name: 'Enter a name of 1–80 characters.', 'duplicate-name': 'Another size has this name.', dimension: 'Enter whole pixels from 1 to 4096, up to 2,073,600 px in all (1920 × 1080).', 'duplicate-dimensions': 'Another size has these dimensions.' },
  delivery: 'Prepare and save', directory: 'Save to Folder…', zip: 'Download ZIP',
  receiptFiles: 'Files', zipRequested: (count: number) => `ZIP of ${countNoun(count, 'copy', 'copies')} requested.`,
  savedCount: (saved: number, total: number) => `${countText(saved)} of ${countNoun(total, 'copy', 'copies')} saved and checked.`,
  zipFact: 'A ZIP download can’t confirm that the files were saved.',
  selectFirst: 'Select at least one copy first.', stopped: 'Stopped. Earlier results and selections were cleared.',
  delivering: 'Saving… Closing or stopping prevents further writes; files already created stay.',
  source: (index: number, name: string) => `${name} · Photo ${index + 1}`,
  duplicateName: 'Another photo has this name; the photo number tells them apart.',
  deliveryStartError: 'Saving could not start. Choose the folder again, or download the ZIP.',
  closedDelivery: 'Stopping. Files already created stay in the chosen folder. Keep this window open to see which ones.',
  saved: 'Saved and checked', uncertain: 'May be saved; not checked', unwritten: 'Not written', downloaded: 'Sent to Downloads',
  duplicate: (index: number) => `Identical to Photo ${index + 1}; both are kept.`,
  files: (count: number) => countNoun(count, 'photo'),
  progress: (done: number, total: number) => `${countText(done)} of ${countNoun(total, 'copy', 'copies')} finished`,
  bytes: (bytes: number) => formatBytes(bytes),
  selected: (count: number, bytes: number, held = 0) => `${countNoun(count, 'copy', 'copies')} selected · ${formatBytes(bytes)}${held ? ` · ${countText(held)} not made` : ''}`,
  dimensions: dimensionText,
  wrongType: (skipped: number) => `${countNoun(skipped, 'file')} not added. Only PNG and JPEG photos work here.`,
  needFiles: 'Choose PNG or JPEG photos first.',
  needSrgb: 'Turn on Standard color (sRGB) to confirm these photos have no color profile.',
  countLimit: `Choose up to ${countNoun(LIMITS.sources, 'photo')} at once. For more: ${PROJECT_WAY}.`,
  unexpected: 'Processing could not finish. Prepare the sizes again.',
  deliveryError: (_reason: string) => 'Saving stopped. Check each file below before trying again. Files already created were not removed.',
} as const;
/** Both limits count over the whole run, so a held copy says nothing about its photo. */
const NO_ROOM_LEFT = 'There was no room left for this copy. Save the finished ones, then prepare the rest.';
const reasons: Record<string, string> = {
  'metadata-unsupported': 'This PNG has extra metadata. Save a plain copy without it.',
  'alpha-unsupported': 'This PNG contains transparent or translucent pixels.', 'png-format': 'Use noninterlaced 8-bit RGB or RGBA PNG.',
  'jpeg-memory-limit': 'This JPEG is too large to open in this tool.',
  'jpeg-invalid-data': 'This JPEG is damaged or incomplete.',
  'jpeg-worker-required': 'This JPEG could not be opened. Try preparing the sizes again.',
  'decoder-dimension-mismatch': 'The photo’s dimensions changed while opening it.',
  'invalid-png': 'This PNG is incomplete or unsupported.', 'invalid-crc': 'This PNG is damaged or incomplete. Choose another file.',
  'invalid-stream': 'This PNG’s image data is damaged or incomplete.',
  'upscale-required': 'This size would enlarge the photo.', 'projected-frame-below-one-pixel': 'The photo would become thinner than one pixel.',
  'source-bytes-limit': 'This file is over the 32 MB limit.', 'source-dimensions-limit': 'This photo is over 8 million pixels or 8,192 px on a side.',
  'target-dimensions-limit': 'Enter whole dimensions within 2,073,600 pixels and 4,096 px on a side.',
  'target-name': 'Enter a size name of 1–80 characters.', 'duplicate-target': 'Size names and dimensions must be distinct.',
  'resample-work-or-memory-limit': 'This photo is too large to resize to this size here.', 'retained-memory-limit': NO_ROOM_LEFT,
  'batch-work-limit': NO_ROOM_LEFT, 'stopped': 'Stopped. Prepare the sizes again to make this copy.',
  'worker-failed': 'Preparing the sizes stopped unexpectedly. Your source files are unchanged. Try again.', 'processing-failed': COPY.unexpected,
};
const jpegDamaged = new Set([
  'jpeg-invalid-data', 'jpeg-truncated', 'jpeg-invalid-segment', 'jpeg-invalid-marker',
  'jpeg-missing-end-or-frame', 'jpeg-trailing-or-empty', 'jpeg-invalid-frame', 'jpeg-invalid-scan',
  'jpeg-invalid-components', 'jpeg-invalid-scan-component', 'jpeg-invalid-restart-interval',
  'jpeg-invalid-quantization-table', 'jpeg-invalid-huffman-table', 'jpeg-missing-quantization-table',
  'jpeg-invalid-or-missing-huffman-table',
]);
const jpegMetadata = 'This JPEG carries a color profile or camera details, which can’t be used here. A project can export it.';
const jpegContainer = 'Use a complete, standard JPEG. Progressive JPEGs don’t work here.';
export const heldReason = (reason?: string) => reasons[reason ?? '']
  ?? (reason && jpegDamaged.has(reason) ? reasons['jpeg-invalid-data']!
    : reason === 'jpeg-metadata-unsupported' ? jpegMetadata : reason?.startsWith('jpeg-') ? jpegContainer : COPY.unexpected);
