/** Code loaded when one photo's edit goes to others: a part of `BACKGROUND_FEATURE_SOURCE_PATHS` in `chunk-policy.ts`. */
export const SHARED_EDIT_SOURCE_PATHS = {
  'menu-rare-paste-adjustments': [
    'src/lib/effect/copiedAdjustments.ts',
    'src/ui/canvas/photoVersionPictures.ts',
    'src/ui/dialogs/PasteAdjustmentsDialog.tsx',
    'src/ui/dialogs/pasteAdjustments.ts',
    'src/ui/dialogs/pasteAdjustmentsByNumber.ts',
    'src/ui/dialogs/pasteAdjustmentsCopy.ts',
    'src/ui/dialogs/putOnPhoto.ts',
  ],
  // By itself: the badges read its currencies, and must not load the paste group for them.
  'menu-rare-price-words': ['src/lib/badge/priceWords.ts'],
  // Uses the paste group's code, so it is stored for offline use at the same time as that group.
  'menu-rare-give-edit': ['src/ui/projects/give-edit-lazy/GiveEditDialog.tsx', 'src/ui/projects/give-edit-lazy/giveEdit.ts',
    'src/ui/projects/give-edit-lazy/offscreenGiveEdit.ts', 'src/ui/projects/give-edit-lazy/PhotoChoice.tsx', 'src/ui/projects/give-edit-lazy/tellPhotosEdited.ts'],
  // Uses the group above.
  'menu-rare-replaced-files': ['src/ui/projects/replaced-files-lazy/ReplacedFilesDialog.tsx', 'src/ui/projects/replaced-files-lazy/settleReplacedFiles.ts'],
  // By itself: the project page and the export window look for replaced files without the window that asks about them.
  'menu-rare-replaced-files-scan': ['src/ui/projects/replaced-files-lazy/replacedFiles.ts', 'src/ui/projects/replaced-files-lazy/replacedFilesCopy.ts',
    'src/ui/projects/replaced-files-lazy/useReplacedPhotos.ts', 'src/ui/projects/replaced-files-lazy/keepLinkedFileFacts.ts', 'src/lib/library/linkedFolderDates.ts'],
  // Uses the group above, and the finder's code that is stored for offline use as well.
  'menu-rare-all-photos': ['src/ui/projects/all-photos-lazy/AllPhotosDialog.tsx', 'src/ui/projects/all-photos-lazy/allPhotosCopy.ts',
    'src/ui/projects/all-photos-lazy/allPhotosEdit.ts', 'src/ui/projects/all-photos-lazy/allPhotosSearch.ts'],
  // The way back of a given edit and of a set Ask kept.
  'menu-rare-head-revert': ['src/lib/library/projectHeadRevert.ts'],
  // By itself: a start of the app reads it as soon as any project was given an edit.
  'menu-rare-given-edits': ['src/ui/projects/give-edit-lazy/LatePhotoWatch.tsx', 'src/ui/projects/give-edit-lazy/giveEditCopy.ts', 'src/ui/projects/give-edit-lazy/givenEdits.ts',
    'src/ui/projects/photosByReason.ts'],
  // View -> Group similar shots: stored in the background so By Product users never load it.
  'menu-rare-similar-shots': [
    'src/ui/projects/similar-shots-lazy/ProjectSimilarShotsGrid.tsx',
    'src/ui/projects/similar-shots-lazy/SimilarStackReview.tsx',
    'src/ui/projects/similar-shots-lazy/similarShotFeatures.ts',
    'src/ui/projects/similar-shots-lazy/similarShotFlags.ts',
    'src/ui/projects/similar-shots-lazy/similarShotGrouping.ts',
    'src/ui/projects/similar-shots-lazy/similarShotStore.ts',
    'src/ui/projects/similar-shots-lazy/useSimilarShots.ts',
  ],
  'menu-rare-calendar': [
    'src/lib/document/calendar/calendarDates.ts',
    'src/lib/document/calendar/calendarDocument.ts',
    'src/lib/document/calendar/calendarLayout.ts',
    'src/lib/export/pdfProductionGeometry.ts',
    'src/ui/projects/calendar-lazy/CalendarDialog.tsx',
    'src/ui/projects/calendar-lazy/CalendarExportDialog.tsx',
    'src/ui/projects/calendar-lazy/CalendarPagePreview.tsx',
    'src/ui/projects/calendar-lazy/CalendarWorkspaceBar.tsx',
    'src/ui/projects/calendar-lazy/calendarProject.ts',
    'src/ui/projects/calendar-lazy/calendarUiActions.ts',
  ],
} as const;
