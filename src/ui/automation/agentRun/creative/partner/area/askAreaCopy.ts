export const ASK_AREA_COPY = Object.freeze({
  thisArea: 'This Area',
  removeArea: 'Clear area',
  removeAreaTooltip: 'Clear this area from the photo',
  pointTool: 'Click Object on Photo',
  pointToolShort: 'Point',
  /** Accessible names: the editor's paint Brush tool already answers to "Brush", so these say what they mark. */
  pointToolLabel: 'Mark an object in Ask: Point',
  brushToolLabel: 'Mark an area in Ask: Brush',
  pointToolTooltip: 'Click an object to change just that part',
  brushTool: 'Brush on Photo',
  brushToolShort: 'Brush',
  brushToolTooltip: 'Brush over a part to change just that part. Or click an object on the photo; click it again for more or less of it.',
  /** Why Point and Brush are unavailable, said in their tooltip and accessible name. */
  toolsWaitForFinder: 'Finding the object you clicked; Brush is back in a moment',
  toolsWaitForTyping: 'Finish typing, then mark an area',
  areaControlsGroup: 'Area marking',
  canvasOverlayRegion: 'Marked area on photo',
  canvasWashLabel: 'Marked area wash',
  pointHint: 'Click an object or background on the photo · Esc cancels',
  /** Esc puts Brush down and keeps the area, so every Brush line says it finishes; Point's Esc cancels. */
  brushHint: 'Brush over the part to change · [ ] size · Esc finishes',
  clearedBySize: 'This area was cleared because the photo changed size.',
  composerQuestion: 'What should change here?',
  pendingDragHint: (prompt: string) => /\bEsc\b/u.test(prompt) ? prompt : `${prompt} · Esc cancels`,
  cancelPendingDrag: 'Cancel',
  /** Beside a request that waits for a click, where Google can make the picture from the words alone. */
  pictureInstead: 'Let Google Do It…',
  pictureInsteadTooltip: 'One picture made by Google from your words, no click needed. First you see what goes there and what it costs.',
  findingObject: 'Finding object…',
  /** The one question before the object finder's download; the size is the pinned files' own. */
  finderAsk: (megabytes: number) => `To outline the object you mark, Ask needs a one-time ${megabytes} MB download. It runs on this device.`,
  /** Beside that question when Send was pressed while a clicked object waits on it; the next press sends. */
  finderSendHeld: 'Your mark is not included until you answer this question; press Send again to send without it.',
  /** Said when a send was pressed while a clicked object is still being found; the next press sends. */
  pickSendHeld: 'Your mark is still being found, so it is not included yet. Wait a moment, or press Send again to send without it.',
  /** After Not Now or Cancel: what is missing, with the way back to the question beside it. */
  finderWithout: 'Without the download, Ask outlines objects less exactly. You can still brush over the part to change.',
  finderAskAgain: 'Download…',
  /** That download running; the canvas draws the same percentage round the click. */
  selectorDownload: (percent: number) => `Downloading the object finder · ${percent}%`,
  selectorDownloadLabel: 'Object finder download',
  selectorCancelTooltip: 'Stop the download and use the quick pick',
  /** Brush's sentence, said on the marking surface while it has keyboard focus, and as its accessible name. */
  keyboardMark: 'Arrow keys place a box · Shift+arrows resize it · Enter marks it · Esc finishes',
  /** Point's keyboard sentence: Enter asks the object finder about the box's centre; the box is the fallback. */
  keyboardPoint: 'Arrow keys place a box · Enter finds the object at its center · Esc cancels',
  /** Said on the composer, before Send, when a Point pick took the table or wall instead of the object. */
  pickBackground: 'That picked up the background. Click the object again or use Brush.',
  /** Said before Send when the marked area (any Ask mark) covers more than half of the photo. */
  markCoversMostOfPhoto: 'This area covers most of the photo. Choose Mark less on the photo.',
  /** The same while Brush is on, when the tag on the photo shows its brush signs instead of Mark less. */
  markCoversMostWhileBrushing: 'This area covers most of the photo. Use − on the photo to take some away.',
  /** The same with a draft or Point on, when the tag is not on the photo at all. */
  markCoversMostNoTag: 'This area covers most of the photo.',
  /** Said when the object finder's answer was itself background; nothing is marked. */
  pickUnclear: 'I couldn’t find a clear subject. Click it again or use Brush.',
  /** A one-click subject confirmation that found no clean edge never applies the rough disc. */
  subjectNotSeparated: 'I couldn’t separate that subject cleanly; try marking it with Brush',
  /** The mark's menu on the photo (askAreaMenu.ts). */
  menuLabel: 'Change this area',
  /** Names what goes, because the × beside it clears only the area. */
  menuRemove: 'Remove object',
  /** Said for a removal that could not tell the thing from its ground and filled the marked area instead. */
  filled: 'Filled the area from what’s around it.',
  /** The same removal in the bar, the kept line and History. */
  filledName: 'Filled the area',
  menuRecolor: 'Recolor',
  menuBlur: 'Blur',
  menuCutOut: 'Cut Out',
  menuCutOutTooltip: 'Show only this. The rest is hidden, not deleted.',
  menuCutOutDone: 'Cut out. The rest is hidden, not deleted.',
  menuPutBehind: 'Put Behind',
  menuPutBehindTooltip: (layer: string) => `Put “${layer}” behind this`,
  menuPutBehindDone: (layer: string) => `“${layer}” now stands behind it, also when you move it.`,
  menuPutBehindSelf: (layer: string) => `This is part of “${layer}” itself. Tap what should stand in front of it.`,
  /** The photo was edited while Cut Out was at work, or could not take it. */
  menuPhotoChanged: 'The photo changed meanwhile. Try again.',
  menuNotDone: 'That did not work here. The photo has not changed.',
  menuAllPhotos: 'In All Photos…',
  menuAllPhotosTooltip: 'Find what looks the same in the other photos of this project',
  menuMore: 'More',
  menuMoreLabel: 'More changes for this area',
  menuMarkLess: 'Mark less',
  menuMarkLessTooltip: 'Brush away what should stay as it is.',
  menuPickLayer: 'Pick Layer…',
  menuPaid: 'Paid',
  menuPaidTooltip: 'May use paid images',
  menuBrushAdd: 'Brush to add to this area',
  menuBrushTakeAway: 'Brush to take away from this area',
  /** The one line inside the tag while its brush is on. */
  menuBrushHint: '[ ] size · Esc finishes',
});
