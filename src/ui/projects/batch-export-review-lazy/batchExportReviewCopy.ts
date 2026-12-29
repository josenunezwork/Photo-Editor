import type {
  BatchExportBackground,
  BatchExportConflictPolicy,
  BatchExportFormat,
  BatchExportLongEdgePreset,
  BatchExportNamingPattern,
  BatchExportSettings,
} from '@/lib/library/batchExportSettings';
import type { FolderTemplateError, NameTemplateError, NameTemplateToken } from '@/lib/library/batchExportNameTemplate';
import { countNoun, countText, dimensionText, numberText, roundForDisplay } from '@/lib/shell/copyFormat';

type MoreOptionsAdded = Partial<Pick<BatchExportSettings, 'altTextTemplate' | 'customSuffix' | 'fileAuthor' | 'fileCopyright' | 'folderTemplate' | 'format'>>;

interface DimensionBucket {
  readonly width: number;
  readonly height: number;
  readonly count: number;
}

function noSkuMatches(count: number): string {
  return count === 1
    ? 'This photo has no matched SKU or handle.'
    : `None of these ${countNoun(count, 'photo')} have a matched SKU or handle.`;
}

/** The first five names in quotes, then how many more. */
function quotedNames(names: readonly string[]): string {
  const shown = names.slice(0, 5).map(name => `“${name}”`).join(', ');
  return names.length > 5 ? `${shown} and ${countNoun(names.length - 5, 'other')}` : shown;
}

export const BATCH_EXPORT_REVIEW_COPY = Object.freeze({
  title: 'Export Selected Photos',
  projectTitle: 'Export Photos',
  /** Not "kept": a photo kept and then rejected still goes out this way. */
  lookTitle: 'Export Photos from This Look',
  description: 'Review the export settings. Your choices are remembered on this device.',
  // Matches rememberLookExportChoices: naming and both CSV choices are saved when the export starts.
  lookDescription: 'Naming and the list and audit CSV choices are remembered on this device when you export. Size and format follow this export only.',
  groups: { photos: 'Photos', format: 'File type and size', names: 'Names', alsoWrite: 'Also write', moreOptions: 'More options' },
  presets: {
    unreadable: (count: number) => (count === 1 ? 'A saved preset couldn’t be read, so it isn’t listed. It’s still on this device, unchanged.'
      : `${count.toLocaleString('en-US')} saved presets couldn’t be read, so they aren’t listed. They’re still on this device, unchanged.`),
    label: 'Preset',
    none: 'No Preset',
    changed: (name: string) => `${name} (changed)`,
    save: 'Save as Preset…',
    update: 'Update',
    updateLabel: (name: string) => `Update preset ${name}`,
    // Delete destroys: the stored preset is gone from this device, so it asks first and says what it did.
    delete: 'Delete',
    deleteLabel: (name: string) => `Delete preset ${name}`,
    deleteConfirmBody: (name: string) => `${name} will be deleted from this device. Exports already saved are not affected.`,
    deleteConfirm: 'Delete Preset',
    deleteConfirmLabel: (name: string) => `Confirm delete preset ${name}`,
    deleteCancel: 'Keep Preset',
    deleted: (name: string) => `Deleted preset ${name}.`,
    nameLabel: 'Preset name',
    nameSave: 'Save',
    nameCancel: 'Cancel',
    problems: {
      empty: 'Type a name for the preset.',
      'too-long': 'Use 40 characters or fewer.',
      duplicate: 'A preset with that name already exists. Use another name.',
      full: 'You can keep up to 24 presets. Delete one first.',
    },
    several: {
      open: 'Export with Several Presets…',
      close: 'Hide Several Presets',
      legend: 'Presets to export with',
      help: 'Each preset saves its own copy of the photos, in a folder named after the preset.',
      needTwo: 'Tick two or more presets to export with several at once.',
      chosen: (count: number) => `${count} presets ticked. Export saves one folder for each.`,
      downloadsRefused: 'Several presets need a folder or a ZIP, so each preset gets its own folder.',
      confirm: (photos: number, presets: number) => `Export ${countNoun(photos, 'Photo', 'Photos')} × ${presets} Presets`,
      summaryTitle: 'Preset folders',
      editSettings: 'Edit a preset’s settings',
      sizeFull: 'full size',
      sizeLongEdge: (px: number) => `${px.toString()} px`,
      sizeSquare: (px: number) => `${px.toString()} px square`,
      summaryLine: (path: string, format: string, size: string) => `${path} · ${format}, ${size}`,
      templateProblem: (preset: string, problem: string) => `${preset}: ${problem}`,
      /** Finishing a several-preset export after presets it used were deleted: which are gone, and what runs instead. */
      resumeGone: (gone: readonly string[], several: boolean) => `${gone.join(', ')} ${gone.length === 1 ? 'was' : 'were'} deleted since this export started, so ${several
        ? (gone.length === 1 ? 'it is' : 'they are') + ' left out.'
        : 'this finishes as one export with the settings below.'}`,
      /** One preset's photos still over its file-size limit, after the several-preset summary. */
      overCap: (preset: string, overCapSummary: string) => `In ${preset}, ${overCapSummary}`,
      progress: (index: number, total: number, preset: string) => `Preset ${index} of ${total}: ${preset}`,
      summary: (
        results: readonly { readonly presetName: string; readonly status: 'completed' | 'stopped' | 'failed' | 'not-run'; readonly exported: number; readonly failed?: number }[],
        zipNotSaved: boolean,
      ) => [
        ...(zipNotSaved ? ['The ZIP was not saved.'] : []),
        ...results.map(result => result.status === 'not-run' ? `${result.presetName}: not run`
          : result.status === 'failed' ? `${result.presetName}: could not finish`
            : `${result.presetName}: ${countNoun(result.exported, 'photo')} exported${result.failed ? `, ${countText(result.failed)} not exported` : ''}${result.status === 'stopped' ? ', then stopped' : ''}`),
      ].join(' · '),
    },
  },
  secondSize: {
    name: 'Second size',
    add: 'Add a Second Size',
    longEdge: 'Second size, long edge in pixels',
    square: 'Second size, square side in pixels',
    remove: 'Remove the second size',
    help: 'Every photo is saved in both sizes, each in a folder of its own.',
    same: 'This is the first size. Choose another one.',
    confirm: (photos: number) => `Export ${countNoun(photos, 'Photo', 'Photos')} in 2 Sizes`,
    progress: (index: number, size: string) => `Size ${index} of 2: ${size}`,
    downloadsRefused: 'Two sizes need a folder or a ZIP, so each size gets its own folder.',
  },
  scopeLabel: 'Photos to include',
  /**
   * The photos these choices write are the ones whose saved picture has a look: a reject among them goes out, a photo
   * left out or finished by hand does not. That is not the page's "kept", so the words do not say kept.
   */
  withLook: 'Photos with a look',
  withNamedLook: (lookName: string, fixed: number) => `Photos with “${lookName}”${fixed > 0 ? ` and ${countText(fixed)} you fixed` : ''}`,
  remainingWithLook: 'Remaining photos with a look',
  scopeOption: (label: string, count: number) => `${label} (${count})`,
  /** A dimmed choice says why. Kept photos are not known to be none until the look states have been read. */
  scopeOptionEmpty: (label: string, id: string, lookStatus: 'loading' | 'unavailable' | 'ready') => {
    if (id !== 'edited-kept' && id !== 'kept') return `${label} · ${id === 'changed' ? 'nothing changed' : 'none to export'}`;
    return `${label} · ${lookStatus === 'loading' ? 'checking…' : lookStatus === 'unavailable' ? 'couldn’t check' : 'none yet'}`;
  },
  /** Why the sheet did not open on the usual choice, and how many photos go out instead. */
  scopeOpenedElsewhere: (usual: string, count: number, all: boolean) => {
    const photos = `${all && count > 1 ? 'all ' : ''}${countNoun(count, 'photo')}`;
    return usual === 'edited-kept' ? `No photos are edited or kept yet. This exports ${photos} as ${count === 1 ? 'it is' : 'they are'}.`
      : `${usual === 'changed' ? 'Nothing has changed since the last export.' : 'No shown photos to export.'} This exports ${photos}.`;
  },
  /** Why every choice is empty: the photos the person left out, the ones no export here can read, or both. */
  nothingToExport: (leftOut: number, elsewhere: number) => leftOut === 0
    ? 'This project’s photos are on another device, so there is nothing to export here.'
    : `You chose Leave Out for ${elsewhere === 0 ? 'every photo in this project' : countNoun(leftOut, 'photo')}${
      elsewhere === 0 ? '' : ` and ${elsewhere === 1 ? 'the other is' : 'the others are'} on another device`}, so there is nothing to export.`,
  // With none needing a check in this scope the clause is left out: "0 photos still need a check" read as the
  // whole project being checked while photos outside the scope still were not.
  scopeAppearance: (kept: number, needsCheck: number) => needsCheck === 0 ? `${countNoun(kept, 'photo')} with a look`
    : `${countNoun(kept, 'photo')} with a look · ${countNoun(needsCheck, 'photo')} still ${needsCheck === 1 ? 'needs' : 'need'} you`,
  /** `added`: the settings behind the closed line. It names each that ends up in the files or their names, so none goes out unseen. */
  moreOptionsSummary: (conflict: string | null, list: boolean, audit: boolean, added: MoreOptionsAdded = {}) => {
    const on = [list ? 'list (CSV)' : '', audit ? 'audit (CSV)' : ''].filter(Boolean).join(' and ');
    const extra = on ? on.charAt(0).toUpperCase() + on.slice(1) : '';
    const clash = conflict ? `If a file is already there: ${conflict.charAt(0).toLowerCase() + conflict.slice(1)}` : '';
    const typed = (label: string, value: string | undefined) => value?.trim() ? `${label} “${value.trim()}”` : '';
    // WebP files carry neither, which the fields themselves say.
    const carries = added.format !== 'webp';
    return [
      clash, typed('Text after the name', added.customSuffix), typed('Subfolder', added.folderTemplate),
      carries ? typed('Author', added.fileAuthor) : '', carries ? typed('Copyright', added.fileCopyright) : '',
      list ? typed('Alt text', added.altTextTemplate) : '', extra,
    ].filter(Boolean).join(' · ') || 'Nothing extra';
  },
  includeFixedLabel: (count: number) => `Include ${countNoun(count, 'photo')} you fixed`,
  includeFixedHelp: 'Photos you fixed yourself after the run export as you saved them.',
  noFinishedPhotos: 'No edited or kept photos to export. Choose another scope to export photos without the look.',
  lookStatus: {
    loading: 'Checking which photos have a look…',
    unavailable: 'Couldn’t check which photos have a look. Choose which photos to export.',
  },
  sourceLabel: 'Photo source',
  sourceEdited: 'Saved project appearance',
  sourceOriginals: 'Linked originals where available',
  savedAppearanceHelp: 'Exports saved copies. Originals stay unchanged, and drafts stay out.',
  unsavedPhotos: (count: number) => `${countNoun(count, 'photo')} with unsaved edits`,
  originalFallback: (count: number) => count === 1
    ? '1 photo has no linked original and will use its saved project copy.'
    : `${countNoun(count, 'photo')} have no linked original and will use their saved project copies.`,
  formatLabel: 'Format',
  formats: {
    jpeg: 'JPEG (.jpg)',
    png: 'PNG (.png)',
    webp: 'WebP (.webp)',
  } satisfies Record<BatchExportFormat, string>,
  longEdgeLabel: 'Size',
  longEdgePresets: {
    full: 'Full size',
    '4096': '4096 px long edge',
    '2048': '2048 px long edge (web & catalog)',
    '1600': '1600 px long edge',
    '1080': '1080 px long edge',
    custom: 'Custom long edge…',
    square: 'Square…',
  } satisfies Record<BatchExportLongEdgePreset, string>,
  customLongEdgeLabel: 'Custom long edge (px)',
  squareEdgeLabel: 'Square side (px)',
  longEdgeHelp: 'Smaller photos keep their original dimensions without upscaling.',
  squareHelp: 'Centers each photo in a square and pads smaller photos at their original size.',
  squareEnlargeHelp: 'Centers each photo in a square and enlarges smaller photos to fill it.',
  enlargeSquare: {
    off: (smaller: number, total: number, target: number) => {
      if (total === 1) return `1 photo is smaller than ${target} px, so its product comes out smaller.`;
      if (smaller === total) return `All ${countNoun(total, 'photo')} are smaller than ${target} px, so their products come out smaller.`;
      if (smaller === 1) return `1 of ${countNoun(total, 'photo')} is smaller than ${target} px, so its product comes out smaller.`;
      return `${countText(smaller)} of ${countNoun(total, 'photo')} are smaller than ${target} px, so their products come out smaller.`;
    },
    on: (smaller: number, largestFactor: number) => {
      const rounded = roundForDisplay(largestFactor, 1);
      const factor = rounded >= 1.1 ? `${numberText(rounded, 1)}×` : null;
      const soft = rounded >= 2;
      if (smaller === 1) {
        return `1 photo is enlarged to fill the square${factor ? `, ${factor}` : ''}.${soft ? ' It may look soft.' : ''}`;
      }
      return `${countNoun(smaller, 'photo')} are enlarged to fill the square${factor ? `, up to ${factor}` : ''}.${soft ? ' They may look soft.' : ''}`;
    },
    onUnknown: 'Smaller photos are enlarged to fill the square.',
    enlarge: (smaller: number) => (smaller === 1 ? 'Enlarge It' : 'Enlarge Them'),
    keepSize: (smaller: number) => (smaller === 1 ? 'Keep Its Size' : 'Keep Their Size'),
  },
  mixedDimensions: (buckets: readonly DimensionBucket[]) => {
    const sizes = buckets.slice(0, 3).map(({ width, height, count }) =>
      `${count} at ${dimensionText(width, height)}`);
    const otherPhotos = buckets.slice(3).reduce((total, bucket) => total + bucket.count, 0);
    if (otherPhotos > 0) sizes.push(countNoun(otherPhotos, 'photo at another size', 'photos at other sizes'));
    return ['Full-size exports', ...sizes].join(' · ');
  },
  qualityLabel: 'Quality',
  qualityValue: (quality: number) => `${quality.toString()}%`,
  fileSize: {
    label: 'Keep each file under (KB)',
    placeholder: 'No limit',
    help: 'Lowers quality, then size (never below 1000 px on the short side). Photos that still don’t fit are listed when the export ends.',
    pngNote: 'PNG is lossless, so its file size cannot be limited. Choose JPEG or WebP to set a limit.',
    invalid: 'Enter a whole number of KB from 1 to 100,000, or leave it empty for no limit.',
    /** The end-of-export line naming photos that could not meet the limit. */
    overCapSummary: (names: readonly string[], capKb: number) => {
      const shown = names.slice(0, 5).map(name => `“${name}”`);
      const more = names.length - shown.length;
      const list = more > 0 ? `${shown.join(', ')} and ${countNoun(more, 'other')}` : shown.join(', ');
      return `${countNoun(names.length, 'photo is', 'photos are')} over ${capKb.toLocaleString('en-US')} KB: ${list}.`;
    },
  },
  /** The end-of-export line naming kept photos whose look could not be drawn again, so that their saved picture went out. */
  savedPictureSummary: (names: readonly string[]) => {
    return `${countNoun(names.length, 'photo was exported as it was saved, because its look', 'photos were exported as they were saved, because their look')} could not be drawn again: ${quotedNames(names)}. The colors or edges can differ slightly.`;
  },
  /** The end-of-export line for "Replace it": which files stayed because they are not the app's own. */
  filesStayed: (names: readonly string[]) => names.length === 1
    ? `A file in the folder may be yours, so it was left alone: ${quotedNames(names)}. The new one is beside it, with a number in its name.`
    : `${countNoun(names.length, 'file')} in the folder may be yours, so they were left alone: ${quotedNames(names)}. The new ones are beside them, with a number in the name.`,
  /** After a "Replace it" export: the app's own files from an earlier export that this export did not write. */
  earlierExportFiles: (names: readonly string[]) => names.length === 1
    ? `1 file from an earlier export is still in the folder: ${quotedNames(names)}.`
    : `${countNoun(names.length, 'file')} from an earlier export are still in the folder: ${quotedNames(names)}.`,
  /** Asked once a folder is picked for "Changed", when that folder needs other photos than the ones chosen. */
  pickedFolder: {
    neededTitle: (folder: string, count: number) => `“${folder}” needs ${countNoun(count, 'photo')}`,
    currentTitle: (folder: string) => `“${folder}” is up to date`,
    partTitle: (folder: string) => `“${folder}” does not have every photo`,
    addMissing: (count: number) => count === 1 ? 'Also export the 1 photo that is not in this folder' : `Also export the ${countText(count)} photos that are not in this folder`,
    unknownTitle: (folder: string) => `No known export in “${folder}”`,
    unknownMeaning: 'The app does not know what this project wrote there, so it cannot say what changed since. If the folder should hold every photo, export all.',
    meaning: (when: string, changed: number, added: number, unsure: number) => [
      `Last export there: ${when}.`,
      changed + added + unsure === 0 ? 'Nothing in it changed since.' : '',
      changed > 0 ? `${countNoun(changed, 'photo')} in it changed since.` : '',
      added > 0 ? `${countNoun(added, 'photo')} ${added === 1 ? 'is' : 'are'} new.` : '',
      unsure > 0 ? `For ${countNoun(unsure, 'photo')} the app cannot tell, so ${unsure === 1 ? 'it goes' : 'they go'} too.` : '',
    ].filter(Boolean).join(' '),
    chosen: (count: number) => `You chose the ${countNoun(count, 'photo')} changed since the last export, whichever folder that went to.`,
    neverThere: (count: number) => `${countText(count)} of them never went to this folder.`,
    cancel: 'Cancel',
    exportChosen: (count: number, more: number) => `Export the ${countText(count)} Chosen${more > 0 ? ` and ${countText(more)} More` : ''}`,
    exportNeeded: (count: number) => `Export ${countNoun(count, 'Photo', 'Photos')}`,
    exportAll: (count: number) => `Export All ${countText(count)}`,
  },
  replaceQuestion: {
    title: (count: number) => count === 1 ? 'Replace a file that may be yours?' : `Replace ${countNoun(count, 'file')} that may be yours?`,
    meaning: (count: number) => `${count === 1
      ? 'The app has no record of writing this file as it is now. It may be your own photo, an original of a project that was renamed or moved since, an export changed since, or one from an earlier version of the app. If you keep it, the new one goes beside it.'
      : 'The app has no record of writing these files as they are now. They may be your own photos, originals of a project that were renamed or moved since, exports changed since, or exports from an earlier version of the app. If you keep them, the new ones go beside them.'} Replacing cannot be undone.`,
    list: 'Files that may be yours',
    stayingList: 'Files that stay in any case',
    staying: (count: number) => `${count === 1 ? 'This file stays' : 'These files stay'} in any case: a project uses ${count === 1 ? 'it as its original' : 'them as originals'}, or the app cannot make sure that none does.`,
    otherWay: 'For a folder with only the new photos, cancel and choose an empty one.',
    cancel: 'Cancel',
    replace: (count: number) => count === 1 ? 'Replace This File' : `Replace These ${countText(count)} Files`,
    keep: (count: number) => count === 1 ? 'Keep It' : 'Keep Them',
  },
  fileMetadata: {
    authorLabel: 'Author in each file',
    copyrightLabel: 'Copyright in each file',
    placeholder: 'None',
    help: 'Written into every JPEG and PNG.',
    webpNote: 'WebP files carry no author or copyright. Choose JPEG or PNG to include them.',
    altTextNote: 'Alt text, when set, is also written into each JPEG and PNG as its description.',
  },
  backgroundLabel: 'Background',
  backgrounds: {
    auto: 'Automatic',
    white: 'White',
    black: 'Black',
  } satisfies Record<BatchExportBackground, string>,
  jpegBackgroundHelp: 'JPEG fills transparent areas with white by default.',
  alphaBackgroundHelp: 'Automatic keeps transparency.',
  namingLabel: 'File names',
  namingPatterns: {
    title: 'Photo name',
    sku: 'SKU',
    'project-seq': 'Project + number',
    'title-seq': 'Photo name + number',
    'prefix-title': 'Prefix + photo name',
    'prefix-seq': 'Prefix + number',
    template: 'Custom…',
  } satisfies Record<BatchExportNamingPattern, string>,
  template: {
    label: 'Pattern',
    defaultText: '{title}-{seq}',
    insertLabel: 'Insert',
    insertPrompt: 'Insert a part…',
    tokens: {
      title: 'Photo name',
      sku: 'SKU (photo name when there is none)',
      seq: 'Sequence number',
      position: 'Image number within its SKU',
      project: 'Project name',
      look: 'Look name',
      width: 'Width in pixels',
      height: 'Height in pixels',
    } satisfies Record<NameTemplateToken, string>,
    help: 'Type text and insert parts. {seq:2} pads the number to 2 digits. {position} numbers each SKU’s images 1, 2, 3.',
    firstNames: 'File name preview',
    sameName: 'Every photo gets the same name, so a number is added: name (2), name (3)…',
    problem: (error: NameTemplateError) => {
      switch (error.kind) {
        case 'empty': return 'Type a name pattern, or insert a part.';
        case 'too-long': return 'Use 120 characters or fewer.';
        case 'unclosed-brace': return 'Each { needs a matching }.';
        case 'unknown-token': return `${error.token} isn’t a part you can use. Choose one from Insert.`;
      }
    },
    // A part whose value is unknown is refused like an unknown part, before any file is written.
    noLook: '{look} needs a look. Export the kept photos of a look, or remove {look}.',
    originalSizesUnknown: 'Sizes of linked originals aren’t known before export. Use the saved project appearance, or remove {width} and {height}.',
    sizesUnknown: (count: number) =>
      `${countNoun(count, 'photo')} ${count === 1 ? 'has' : 'have'} no known size for {width} and {height}. Remove them from the name pattern.`,
  },
  folderTemplate: {
    label: 'Subfolder (optional)',
    placeholder: 'For example {sku}',
    insertLabel: 'Insert into subfolder',
    help: 'Puts each photo in a subfolder named from these parts, one level deep. Leave it empty to keep every file together.',
    firstPaths: 'File name preview',
    downloadsRefused: 'Downloads (not with a subfolder)',
    problem: (error: FolderTemplateError) => {
      switch (error.kind) {
        case 'empty': return 'Type a subfolder pattern, or leave the field empty.';
        case 'too-long': return 'Use 120 characters or fewer.';
        case 'unclosed-brace': return 'Each { needs a matching }.';
        case 'unknown-token': return `${error.token} isn’t a part you can use. Choose one from Insert.`;
        case 'folder-token': return `${error.token} can’t name a subfolder, because each photo would get its own. Use {sku}, {project}, {look} or {title}.`;
        case 'nested': return 'Subfolders go one level deep. Remove the / or \\.';
      }
    },
    emptyFolder: (title: string) => `“${title}” would get an empty subfolder name. Add text or another part.`,
  },
  skuNamingHelp: 'Uses the matched SKU and CSV Image Position. Position 1 gets the plain SKU, and later positions add their number.',
  missingSkuPositions: (count: number) => `Missing CSV image positions for ${countNoun(count, 'product')}`,
  skuPositionGapsFor: (sku: string, gaps: readonly { first: number; last: number }[]) =>
    `${sku} · ${gaps.map(({ first, last }) => first === last ? String(first) : `${first}–${last}`).join(', ')}`,
  skuCoverage: (matched: number, unmatched: number) => matched === 0
    ? `${noSkuMatches(unmatched)} Export will use photo names.`
    : `${matched} matched · ${unmatched} will use photo names`,
  csvSkuCoverage: (matched: number, unmatched: number) => matched === 0
    ? noSkuMatches(unmatched)
    : `${countText(matched)} of ${countNoun(matched + unmatched, 'photo')} matched to a SKU or handle.`,
  includeExportListLabel: 'Also write a list (CSV) of what was exported',
  includeExportListHelp: 'Includes file name, SKU, and pixel size.',
  includeExportAuditLabel: 'Also write an export audit (CSV)',
  includeExportAuditHelp: 'Lists every photo in this review, including any not exported. It stays on this device and is not a release approval.',
  prefixLabel: 'Custom prefix',
  prefixPlaceholder: 'Text before each name',
  suffixLabel: 'Text after each name (optional)',
  previewLabel: 'File name preview',
  previewMore: (example: string, remaining: number) =>
    remaining > 0 ? `${example} (+${countNoun(remaining, 'more file')})` : example,
  cancel: 'Cancel',
  close: 'Close',
  saveToFolder: (count: number) => `Save ${countNoun(count, 'Photo', 'Photos')} to Folder…`,
  whereLabel: 'Save to',
  /** Always shown under Save to: every export file is encoded again and carries only the typed fields. */
  privacyLine: 'Location and camera details are always removed from exported photos.',
  whereOptions: {
    downloads: 'Downloads',
    zip: 'One ZIP file in Downloads',
    folder: 'Folder…',
  },
  whereDownloadsRefused: (limit: number) => `Downloads (only for ${countNoun(limit, 'photo')} or fewer)`,
  whereDownloadsResumeRefused: 'Downloads (not for finishing an export)',
  whereFolderRefused: 'Folder… (this browser can’t save to a folder)',
  zip: (count: number) => `Download ${countNoun(count, 'Photo', 'Photos')} as ZIP`,
  folderError: 'Could not open that folder for writing. Try another folder or download a ZIP.',
  keptScopeChanged: 'The kept photos changed while choosing a folder. Review the photos before exporting.',
  resumeFolderHelp: 'Choose the same folder to finish the export. Files already saved stay there.',
  folderWriteUnavailable: 'This browser could not open the file for writing.',
  folderInvalidName: (name: string) => `“${name}” can’t be used as a file name in a folder.`,
  folderTargetIsFolder: (name: string) => `A folder named “${name}” is already there, so the photo was not saved.`,
  folderSubfolderIsFile: (name: string) => `A file named “${name}” is already there, so its subfolder could not be made.`,
  skippedExisting: (name: string) => `“${name}” was already in the folder, so it was left alone.`,
  conflictLabel: 'If a file is already in the folder',
  conflictPolicies: {
    'keep-both': 'Keep both (add a number)',
    skip: 'Skip it',
    replace: 'Replace it',
  } satisfies Record<BatchExportConflictPolicy, string>,
  conflictReplaceWarning: 'Replaces only files that an earlier export wrote and nobody has changed since. Any other file stays, and the new photo goes beside it. This choice is not remembered.',
  /** Says what each choice does, without steering to Replace: a sequence number can differ from the older file's. */
  conflictChangedHint: 'Exporting to the same folder? Keep both adds numbered copies beside the older files. Replace it writes over the file an earlier export left under the same name, so check the file names first.',
  couldNotDecode: 'This photo could not be read. Open it in the editor to check the file.',
  linkedCompositeMissing: 'The linked file has no saved flattened image.',
  zipWriteFailed: 'The ZIP could not be finished. Try again.',
  zipFileNameTooLong: 'The file name is too long for the ZIP.',
  zipStorageUnavailable: 'This browser could not open temporary storage for the ZIP. Check site storage permissions and try again.',

  confirm: (count: number) => `Export ${countNoun(count, 'Photo', 'Photos')}`,
});
