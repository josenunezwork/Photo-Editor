import type { DeliveryVia, PhotoDelivery } from '@/lib/library/deliverables/deliveryState';
import type { DestinationRecipe, DestinationStarterId } from '@/lib/library/deliverables/destination';
import type { PreflightCheckId } from '@/lib/library/deliverables/preflight';
import type { ReportOutcome } from '@/lib/library/deliverables/deliveryReport';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import { PROJECT_BATCH_EXPORT_COPY } from '@/ui/projects/projectBatchExportCopy';

const photos = (count: number) => countNoun(count, 'photo');
const one = (count: number, single: string, many: string) => count === 1 ? single : many;

export const DELIVERABLES_COPY = {
  title: 'Destinations',
  subtitle: (projectName: string) => `Where “${projectName}” needs to go`,
  strip: {
    label: 'Destinations',
    open: (name: string) => `Open ${name}`,
    waiting: (count: number) => `${count.toString()} to export`,
    held: (count: number) => `${count.toString()} waiting for you`,
    waitingName: (name: string, count: number) => `Show the ${photos(count)} ${name} still needs`,
    upToDate: 'Up to date',
    overCap: (count: number, maxFileKb: number) => `${count.toLocaleString('en-US')} over ${maxFileKb.toLocaleString('en-US')} KB`,
    none: 'Nothing to export',
    exportAll: 'Export All…',
    exportOne: 'Export…',
    manage: 'Manage…',
    report: 'See Report',
    failed: 'This project’s destinations could not be read.',
    tryAgain: 'Try Again',
  },
  nav: { all: 'All Destinations', add: 'Add Destination', limit: (max: number) => `A project holds up to ${max.toString()} destinations.` },
  states: {
    label: 'Photos to show',
    waiting: 'To Export', held: 'Waiting for You', current: 'Up to Date', 'left-out': 'Left Out',
    empty: {
      waiting: 'Every photo here is up to date.',
      held: 'No photo is waiting for you.',
      current: 'No photo has been exported here in its current version.',
      'left-out': 'No photo is left out.',
    },
  },
  photo: ({ state, changed, why }: PhotoDelivery, when: string | null): string => {
    if (state === 'never') return 'Not exported yet';
    if (state === 'held') return 'Has a result you have not kept or put back';
    if (state === 'current') return `Exported ${when ?? ''}`.trim();
    if (state === 'left-out') return why === 'reject' ? 'Rejected, so it is left out' : why === 'project' ? 'Left out of the project by you' : 'Left out by you';
    return `Exported ${when ?? ''}, ${changed === 'settings' ? 'settings changed since' : 'edited since'}`;
  },
  /** Beside a photo that goes out as it is because the person chose Use the Original. */
  original: 'Original',
  leaveOut: 'Leave Out',
  leaveOutName: (title: string) => `Leave out ${title}`,
  include: 'Include',
  includeName: (title: string) => `Include ${title}`,
  leaveOutSelected: (count: number) => `Leave Out ${count.toString()} Selected`,
  showMore: (count: number) => `Show ${count.toString()} More`,
  showInGrid: 'Show in Grid',
  lastExport: (when: string) => `Last export ${when}`,
  neverExported: 'Never exported',
  settingsChanged: (count: number) => `${photos(count)} ${one(count, 'was', 'were')} exported with earlier settings.`,
  overCapLine: (count: number, maxFileKb: number) => `${photos(count)} exported ${one(count, 'is', 'are')} over ${maxFileKb.toLocaleString('en-US')} KB.`,
  overCapBadge: (maxFileKb: number) => `Over ${maxFileKb.toLocaleString('en-US')} KB`,
  edit: 'Edit',
  back: 'Back',
  choiceFailed: 'That choice could not be saved on this device. Try again.',
  table: { destination: 'Destination', waiting: 'To export', current: 'Up to date', leftOut: 'Left out', last: 'Last export', neverLast: 'Never' },
  split: (changed: number, never: number) => [changed ? `${changed.toString()} changed` : '', never ? `${never.toString()} new` : ''].filter(Boolean).join(', '),
  checks: {
    heading: 'Before you export',
    reading: 'Checking the linked files…',
    clear: 'Nothing to check. Every photo is ready.',
    show: 'Show',
    showName: (line: string) => `Show these photos: ${line}`,
    skip: 'Skip these this time',
    smallAny: (count: number) => `${photos(count)} ${one(count, 'is', 'are')} smaller than a destination asks for. ${one(count, 'It is', 'They are')} not enlarged.`,
    edgeBandAny: (count: number, allWhite: boolean) => allWhite
      ? `${photos(count)} ${one(count, 'is', 'are')} not pure white at the edge, so the added background will show.`
      : `${photos(count)} ${one(count, 'does', 'do')} not match the chosen background at the edge, so the added background will show.`,
    line: (id: PreflightCheckId, count: number, recipe: DestinationRecipe): string => {
      switch (id) {
        case 'draft': return `${photos(count)} ${one(count, 'has a result', 'have results')} you have not kept or put back. ${one(count, 'It stays', 'They stay')} out of this export.`;
        case 'elsewhere': return `${photos(count)} ${one(count, 'is', 'are')} on another device, so ${one(count, 'it stays', 'they stay')} out.`;
        case 'unreadable': return `${countNoun(count, 'linked file')} could not be opened, so ${one(count, 'it stays', 'they stay')} out.`;
        case 'permission': return `${countNoun(count, 'linked file')} ${one(count, 'needs', 'need')} your permission. The browser asks when the export starts.`;
        case 'unsaved': return `${photos(count)} ${one(count, 'was', 'were')} edited but not saved. The saved version is exported.`;
        case 'small': return `${photos(count)} ${one(count, 'is', 'are')} ${recipe.shape === 'fit' && recipe.fitBy === 'width' ? `narrower than ${recipe.longEdge.toString()} px` : `smaller than ${recipe.shape === 'canvas' ? dimensionText(recipe.width, recipe.height) : `${recipe.longEdge.toString()} px`}`}. ${one(count, 'It is', 'They are')} not enlarged.`;
        case 'padded': return `${photos(count)} ${one(count, 'has', 'have')} another shape. Background is added at the sides; nothing is cropped.`;
        case 'edge-band': {
          const bg = recipe.background ?? (recipe.format === 'jpeg' ? '#ffffff' : null);
          return bg === '#ffffff'
            ? `${photos(count)} ${one(count, 'is', 'are')} not pure white at the edge, so the added background will show.`
            : `${photos(count)} ${one(count, 'does', 'do')} not match the chosen background at the edge, so the added background will show.`;
        }
      }
    },
    clash: (count: number, name: string) => `${photos(count)} would share a name such as “${name}”. A number is added to tell them apart.`,
  },
  run: {
    where: 'Save to',
    folderSelf: 'Files go straight into the folder you choose.',
    foldersEach: 'Each destination gets its own folder.',
    again: (count: number) => `Export the ${photos(count)} that ${one(count, 'is', 'are')} up to date too`,
    export: (count: number, changedOnly: boolean) => changedOnly ? `Export What Changed (${count.toString()})` : `Export ${countNoun(count, 'Photo', 'Photos')}`,
    exportAll: (files: number) => `Export All Destinations (${countNoun(files, 'File', 'Files')})`,
    nothing: 'Nothing to Export',
    couldNotStart: 'The export could not start. Finish what is running in this project, then try again.',
    scopeOne: (name: string) => name,
    scopeAll: (count: number) => countNoun(count, 'destination'),
    progress: (index: number, total: number, name: string) => `${name} (${index.toString()} of ${total.toString()})`,
  },
  starters: {
    heading: 'Add a destination',
    intro: 'Pick the closest one and change anything. Then export your photos to it here, or to several at once. These are common starting sizes, not a site’s own rules.',
    names: {
      shop: 'Web Shop', marketplace: 'Marketplace', etsy: 'Etsy', 'social-tall': 'Social Portrait', 'social-square': 'Social Square', email: 'Email', full: 'Full Size',
    } satisfies Record<DestinationStarterId, string>,
    help: {
      shop: 'Large squares on white.',
      marketplace: 'Squares on white. Check your marketplace’s rules.',
      etsy: 'Wide pictures on white. A commonly used size; check Etsy’s own advice.',
      'social-tall': 'Tall posts, the whole photo in view.',
      'social-square': 'Square posts, the whole photo in view.',
      email: 'Small files that send easily.',
      full: 'Each photo at its own size, best quality.',
    } satisfies Record<DestinationStarterId, string>,
  },
  editor: {
    newTitle: 'New destination',
    name: 'Name',
    nameNeeded: 'Give this destination a name.',
    nameTaken: 'Another destination has this name.',
    shape: 'Size',
    shapes: { canvas: 'Exact Size', fit: 'Fit to Side', original: 'Own Size' },
    fitBy: 'Which side',
    fitByChoices: { 'long-edge': 'Longest Side', width: 'Width' },
    shapeHelp: {
      canvas: 'Every file has exactly this size. The whole photo is kept, with background beside it.',
      fit: 'Each photo keeps its shape. Its longest side becomes this long; a smaller photo is not enlarged.',
      original: 'Each photo keeps its own size.',
    },
    shapeHelpFitWidth: 'Each photo keeps its shape. Its width becomes this wide; a narrower photo is not enlarged.',
    width: 'Width', height: 'Height', longEdge: 'Side',
    background: 'Background',
    transparent: 'Keep see-through areas',
    format: 'Format',
    formats: { jpeg: 'JPEG', png: 'PNG', webp: 'WebP' },
    quality: 'Quality',
    limit: 'Keep each file under',
    limitField: 'Limit',
    limitExact: 'Quality is lowered to fit. A file that still does not fit is exported anyway and named in the report.',
    limitFit: 'Quality, then size, is lowered to fit. A file that still does not fit is exported anyway and named in the report.',
    names: 'File name',
    tokens: { '{sku}': 'Product', '{position}': 'Photo of Product', '{seq}': 'Number', '{title}': 'Original Name', '{date}': 'Date', '{project}': 'Project' },
    tokenName: (label: string) => `Add ${label} to the file name`,
    unknownToken: (token: string) => `${token} is not something this can fill in.`,
    badTemplate: 'Close every { with a }.',
    emptyTemplate: 'Add at least one part, such as Original Name.',
    preview: 'Preview',
    noPhotos: 'Add a photo to see its file here.',
    colors: 'Colors are exported in sRGB, the standard for the web.',
    save: 'Save Destination',
    add: 'Add Destination',
    cancel: 'Cancel',
    saveFailed: 'This destination could not be saved on this device. Try again.',
    delete: 'Delete Destination…',
    deleteTitle: (name: string) => `Delete “${name}”?`,
    deleteBody: 'Its settings and its record of what was exported are deleted. Your photos and the files already exported stay as they are.',
    deleteConfirm: 'Delete Destination',
  },
  report: {
    title: 'Export Report',
    of: (projectName: string) => `Export report for “${projectName}”`,
    where: (count: number, via: DeliveryVia, folderName?: string) => count === 0 ? 'No photos exported.'
      : `${PROJECT_BATCH_EXPORT_COPY.requestedPhotos(count, via === 'downloads' ? undefined : via, folderName)}.`,
    outcome: { exported: 'Exported', problem: 'Not exported', 'not-reached': 'Not reached', 'left-out': 'Left out' } satisfies Record<ReportOutcome, string>,
    columns: ['Destination', 'Photo', 'Result', 'File', 'Reason'] as const,
    upToDate: (count: number) => `${photos(count)} already up to date`,
    elsewhere: (count: number) => `${photos(count)} on another device`,
    held: { draft: 'Has a result you have not kept or put back', unreadable: 'The linked file could not be opened', reject: 'Rejected' },
    overCap: 'Larger than the file size limit',
    overCapHeading: (count: number, maxFileKb?: number) => maxFileKb !== undefined
      ? `${count.toLocaleString('en-US')} ${one(count, 'is', 'are')} over ${maxFileKb.toLocaleString('en-US')} KB`
      : `${count.toLocaleString('en-US')} ${one(count, 'is', 'are')} over the file size limit`,
    stopped: 'The export ended before this photo.',
    zipLost: 'The ZIP was not saved.',
    leftOutByChoice: 'Left out by you',
    leftOutOfProject: 'Left out of the project by you',
    original: 'Original, as you chose',
    skipped: 'Skipped this time: too small',
    saveCsv: 'Save as CSV',
    saveText: 'Save as Text',
    memory: 'This report is kept until you close the app.',
    unnoted: 'This device could not note what was exported, so these photos still show as waiting. The files themselves are fine.',
    fileName: (projectName: string, extension: string) => `${projectName} export report.${extension}`,
  },
} as const;

/** "2048 × 2048 px · JPEG 85 · under 500 KB": the recipe on one line. */
export function recipeSummary({ shape, fitBy, width, height, longEdge, format, quality, maxFileKb }: DestinationRecipe): string {
  const size = shape === 'canvas' ? dimensionText(width, height)
    : shape === 'fit' ? (fitBy === 'width' ? `Width ${longEdge.toString()} px` : `Longest side ${longEdge.toString()} px`)
    : 'Own size';
  return [size, format === 'png' ? 'PNG' : `${DELIVERABLES_COPY.editor.formats[format]} ${quality.toString()}`,
    ...(maxFileKb !== null && format !== 'png' ? [`under ${maxFileKb.toLocaleString('en-US')} KB`] : [])].join(' · ');
}
