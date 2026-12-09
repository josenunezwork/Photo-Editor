export const ASK_AREA_COPY = Object.freeze({
  thisArea: 'This area',
  removeArea: 'Remove This Area',
  removeAreaTooltip: 'Remove the marked area',
  pointTool: 'Point at Object',
  pointToolShort: 'Point',
  /** Accessible names: the editor's paint Brush tool already answers to "Brush", so these say what they mark. */
  pointToolLabel: 'Mark an object in Ask: Point',
  brushToolLabel: 'Mark an area in Ask: Brush',
  pointToolTooltip: 'Click an object on the photo to mark it',
  brushTool: 'Brush Area',
  brushToolShort: 'Brush',
  brushToolTooltip: 'Drag across the photo to mark a rough area',
  areaControlsGroup: 'Area marking',
  canvasOverlayRegion: 'Marked area on photo',
  canvasWashLabel: 'Marked area wash',
  pointHint: 'Click an object or background on the photo · Esc to cancel',
  brushHint: 'Drag across the photo to brush an area · Esc to cancel',
  /** With an area already there, Brush refines it in place. */
  brushRefineHint: 'Drag to add to the area · hold Alt (Option on a Mac) and drag to take away · Esc when done',
  firstRunHint: 'Click or brush the photo to change just that part.',
  clearedBySize: 'The marked area was cleared because the photo changed size.',
  composerQuestion: 'What would you like to change in this area?',
  pendingDragHint: (prompt: string) => `${prompt} · Esc to cancel`,
  cancelPendingDrag: 'Cancel',
  findingObject: 'Finding object…',
  /** The object selector's one-time download (about 97 MB) on the first Point or Brush mark. */
  selectorDownload: (percent: number) => `Getting the object finder ready (one time) · ${percent}%`,
  selectorDownloadLabel: 'Object finder download',
  selectorCancelTooltip: 'Stop the download and use the quick pick',
  /** Said on the marking surface while it has keyboard focus, and as its accessible name. */
  keyboardMark: 'Arrow keys place a box · Shift+arrows resize it · Enter marks it · Esc cancels',
  /** A one-click subject confirmation that found no clean edge never applies the rough disc. */
  subjectNotSeparated: 'I couldn’t separate that subject cleanly; try marking it with Brush',
});
