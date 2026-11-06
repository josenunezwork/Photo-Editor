export const RETOUCH_COPY = {
  zoom: 'View proof and mark regions', mark: 'Mark a region', pan: 'Pan image',
  fit: 'Fit preview', native: 'Show preview at 100%',
  instructions: '<p>To mark a location, close this view and choose Needs changes first if it is not already selected. Choose Mark a region to draw, or add one using coordinates below. Choose Pan image to scroll the image. Coordinates start at the top left; right and bottom are exclusive. The image is a reduced proof.</p><p id="retouch-message" role="status"></p><label for="region-instruction">Instruction for a new region</label><textarea id="region-instruction" maxlength="500"></textarea><button type="button" id="region-add">Add region</button><div id="region-list"></div>',
  preview: 'Preview: ', previewExplanation: ' pixels. Coordinates use this preview, not the original.',
  region: 'Region ', regionInstruction: 'Instruction for region ', remove: 'Remove region ',
  previewPixels: ' (preview pixels) ', regionField: ' for region ',
  invalidBounds: 'Enter a valid rectangle within the image and a nonempty instruction.',
  invalidInstruction: 'Enter a nonempty instruction of at most 500 characters.',
  limit: 'Choose Needs changes and stay within the region limit.',
  invalidDraw: 'Draw a nonempty rectangle inside the image and enter its instruction.',
  draft: 'Draft region: enter an instruction, then choose Add region.',
  discardDraft: 'Discard the unfinished region?',
  added: 'Region added. Edit its instruction and coordinates below.',
  discard: 'Changing this decision removes its regions. Continue?',
} as const;

export const RETOUCH_WORKLIST_COPY = {
  title: 'Private retouch worklist',
  introduction: 'Client requests only. No edits have been applied. Source boxes use half-open native pixel edges.',
  photoId: 'Photo ID: ', wholeNote: 'Whole-image note:', markedPreview: 'Marked preview of ',
  nativeBox: 'Native box [left, top, right, bottom): ',
} as const;
