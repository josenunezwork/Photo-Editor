/** Native picker descriptors and file-route messages share one supported-format contract. */
import type { Compositor } from '@/engine/Compositor';
import { APP_SHORT_NAME } from '@/lib/brand';
import { countNoun } from '@/lib/shell/copyFormat';
import { isModulePreloadError } from '@/lib/platform/errorLog';
import { operationNotificationPolicy, type NotificationPolicy, type ShowNotification } from '@/lib/platform/notifications';
import { FOREIGN_IMAGE_EXTENSIONS, hasRawImageExtension, hasUndecodedRawExtension, RAW_DECODED_EXTENSIONS } from '@/lib/image/foreignImageFormat';
import { imageSubject, quotedFileName } from '@/lib/image/imageSubject';
import { RASTER_IMAGE_EXTENSIONS } from '@/lib/image/openableImageFile';
import { hasProjectFileExtension, PROJECT_ARCHIVE_EXTENSIONS, PROJECT_FILE_EXTENSIONS } from '@/lib/project/projectFileKinds';

/** The browser adds the first ending to a name typed without one, and lets an older file keep its own. */
const PROJECT_FILE_TYPE = { 'application/x-gimpshop': [...PROJECT_FILE_EXTENSIONS] };

export const OPEN_FILE_ACCEPT_TYPES: FilePickerAcceptType[] = [
  { description: 'Images', accept: { 'image/*': [...RASTER_IMAGE_EXTENSIONS, ...FOREIGN_IMAGE_EXTENSIONS, '.svg'] as `.${string}`[] } },
  { description: `${APP_SHORT_NAME} documents`, accept: PROJECT_FILE_TYPE },
  { description: 'OpenRaster documents', accept: { 'image/openraster': ['.ora'] } },
  { description: 'Photoshop documents', accept: { 'image/vnd.adobe.photoshop': ['.psd', '.psb'] } },
  { description: `${APP_SHORT_NAME} projects`, accept: { 'application/x-gimpshop-project': [...PROJECT_ARCHIVE_EXTENSIONS] } },
];

export const SAVE_PROJECT_ACCEPT_TYPES: FilePickerAcceptType[] = [
  { description: `${APP_SHORT_NAME} documents`, accept: PROJECT_FILE_TYPE },
];

/** HTML accepts a comma-separated string, unlike File System Access descriptors. */
export const OPEN_FILE_INPUT_ACCEPT = `${[...PROJECT_ARCHIVE_EXTENSIONS, ...PROJECT_FILE_EXTENSIONS].join(',')},.ora,.psd,.psb,application/x-gimpshop-project,application/x-gimpshop,image/openraster,image/vnd.adobe.photoshop,image/png,image/jpeg,image/webp,.svg,image/svg+xml,.avif,.heic,.heif,.hif,.tif,.tiff,image/avif,image/heic,image/heif,image/tiff,${RAW_DECODED_EXTENSIONS.join(',')},image/*`;

const OPENABLE_KINDS = `Open a JPEG, PNG, WebP, HEIC, TIFF, RAW, SVG, Photoshop, OpenRaster or ${APP_SHORT_NAME} file.`;

export const UNSUPPORTED_OPEN_FILE_MESSAGE = `This file type can’t be opened. The file is unchanged. ${OPENABLE_KINDS}`;

export const EMPTY_FOLDER_MESSAGE = 'There is nothing in that folder the editor can open.';

/** Nothing in a pick or drop can open: one file gets its own reason, several share one sentence. */
export function nothingOpenableMessage(files: readonly Pick<File, 'name' | 'type'>[]): string {
  if (files.length < 2) return files[0] ? unsupportedOpenFileMessage(files[0]) : UNSUPPORTED_OPEN_FILE_MESSAGE;
  return `None of these ${countNoun(files.length, 'file')} can be opened. The files are unchanged. ${OPENABLE_KINDS}`;
}

/** Files of one batch left unopened because the tabs ran out. */
export function openTabLimitMessage(skipped: number, limit: number): string {
  return `${countNoun(skipped, 'file')} not opened. Up to ${countNoun(limit, 'document')} can stay open at once. Close some tabs, then open the rest.`;
}

/** Drawings and layouts, which have no pixels of their own until something exports them. */
const VECTOR_EXTENSIONS = ['.svgz', '.ai', '.eps', '.pdf'] as const;

function isVectorFile(file: Pick<File, 'name' | 'type'>): boolean {
  const lower = file.name.toLowerCase();
  return VECTOR_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

function isGimpXcfFile(file: Pick<File, 'name' | 'type'>): boolean {
  return file.name.toLowerCase().endsWith('.xcf') || file.type.toLowerCase() === 'image/x-xcf';
}

/** The refusal for one file the open path does not admit: a GIMP file, a camera RAW and a drawing each get their way out. */
export function unsupportedOpenFileMessage(file: Pick<File, 'name' | 'type'>): string {
  if (isGimpXcfFile(file)) return `${imageSubject(file.name)} is a GIMP file. Export it from GIMP as .ora, .psd or PNG and open that.`;
  if (hasRawImageExtension(file.name)) return openDecodeFailureMessage('raw', file.name);
  if (isVectorFile(file)) return `${imageSubject(file.name)} is a drawing or page, not a photo. Export it as PNG and open that.`;
  return `${imageSubject(file.name)} is not a kind of file this app opens. ${OPENABLE_KINDS}`;
}

export const PLACE_IMAGE_UNAVAILABLE_MESSAGE = 'The image could not be placed. Your photo is unchanged. Choose the image again.';

export const OPEN_IN_TAB_LABEL = 'Open in a Tab';
/** Beside a Photoshop file that came in as its finished picture. */
export const OPEN_WITH_LAYERS_LABEL = 'Open with Layers';

export function placeLayeredRefusalMessage(name: string): string {
  return `${quotedFileName(name)} has its own layers, so it can’t be placed as one. Your photo is unchanged.`;
}

/** A decode failure the decoder explains plainly, where the generic "check it opens elsewhere" advice is wrong. */
export type OpenDecodeReason = 'tiff-layout' | 'color-mode' | 'raw' | 'too-large' | 'raw-download' | 'heic-download' | 'tiff-download' | 'ora-download' | 'large-download';

/**
 * Matched by `name`, `code` and message, never `instanceof`: importing a decoder here would pull it into
 * the boot chunk, and an error relayed from the decode worker keeps only those fields. A RAW the decoder
 * reads but finds damaged has no reason here: the generic advice is right for it.
 */
export function openDecodeReason(error: unknown, fileName?: string): OpenDecodeReason | null {
  for (let at = error, depth = 0; at instanceof Error && depth < 4; at = at.cause, depth++) {
    if (at.name === 'TiffDecodeError' && (at as { code?: unknown }).code === 'unsupported') {
      return fileName !== undefined && hasRawImageExtension(fileName) ? 'raw' : 'tiff-layout';
    }
    if (at.name === 'RawDecoderUnavailableError') return 'raw-download';
    if (at.name === 'RawImageDecodeError') {
      const code = (at as { code?: unknown }).code;
      return code === 'too-large' ? 'too-large' : code === 'unsupported' ? 'raw' : null;
    }
    if (at.name === 'HeicDecoderUnavailableError') return 'heic-download';
    // These readers are stored in the background, so before that they can be out of reach offline. A project file
    // needs one only when it is too large to open whole.
    if (fileName !== undefined && isModulePreloadError(at)) {
      if (/\.tiff?$/iu.test(fileName)) return 'tiff-download';
      if (/\.ora$/iu.test(fileName)) return 'ora-download';
      if (hasProjectFileExtension(fileName)) return 'large-download';
    }
    if (at.name === 'PhotoshopLimitError') return 'too-large';
    if (at.name === 'PhotoshopColorModeError') return 'color-mode';
  }
  return fileName !== undefined && hasUndecodedRawExtension(fileName) ? 'raw' : null;
}

const DOWNLOADED_KINDS = {
  'raw-download': 'camera RAW photos', 'heic-download': 'HEIC photos', 'tiff-download': 'TIFF photos',
  'ora-download': 'OpenRaster files', 'large-download': 'documents this large',
} as const satisfies Partial<Record<OpenDecodeReason, string>>;

/** One sentence on what happened, then one action. */
export function openDecodeFailureMessage(reason: OpenDecodeReason, fileName?: string): string {
  const subject = fileName ? imageSubject(fileName) : 'This file';
  if (reason in DOWNLOADED_KINDS) {
    return `${subject} was not opened because ${DOWNLOADED_KINDS[reason as keyof typeof DOWNLOADED_KINDS]} need a one-time download. The file is unchanged. Check your internet connection, then open it again.`;
  }
  if (reason === 'too-large') return `${subject} is larger than this app can open. Export a smaller copy and open that.`;
  if (reason === 'color-mode') return `${subject} uses a color mode this app can’t read. Save it as RGB in the program it came from.`;
  return reason === 'tiff-layout'
    ? `${subject} is a rare kind of TIFF. Save it as a standard TIFF, PNG or JPEG and open that.`
    : `${subject} is a camera RAW this app can’t read yet. Convert it to JPEG, PNG or TIFF.`;
}

export type OpenFailureReason = 'unsupported' | 'color-mode' | 'damaged' | 'empty' | 'not-image' | 'too-large' | 'stalled' | 'raw' | 'raw-download' | 'heic-download' | 'tiff-download' | 'ora-download' | 'large-download' | 'xcf' | 'drawing' | 'layered' | 'oversized' | 'svg';

export interface OpenBatchFailure {
  readonly name: string;
  readonly reason: OpenFailureReason;
}

const OPEN_FAILURE_REASON: Record<OpenFailureReason, string> = {
  unsupported: 'file type not supported',
  'color-mode': 'color mode not supported: save it as RGB',
  damaged: 'may be damaged',
  empty: 'empty, 0 bytes',
  'not-image': 'not an image',
  'too-large': 'too large for this device',
  oversized: 'too large to open whole: open it on its own to see what fits',
  stalled: 'stopped responding, try again',
  raw: 'camera RAW: convert to JPEG, PNG or TIFF',
  'raw-download': 'camera RAW needs an internet connection the first time',
  'heic-download': 'HEIC needs an internet connection the first time',
  'tiff-download': 'TIFF needs an internet connection the first time',
  'ora-download': 'OpenRaster needs an internet connection the first time',
  'large-download': 'too large to open without an internet connection the first time',
  layered: 'has its own layers: open it in a tab',
  drawing: 'drawing or page: export it as PNG',
  svg: 'SVG the editor can’t take: open it on its own to see why',
  xcf: 'GIMP file: export it as .ora, .psd or PNG',
};

/** A camera RAW the editor does not read, a GIMP file and a drawing are each still a picture: say what to do with it. */
function batchReason({ name, reason }: OpenBatchFailure): OpenFailureReason {
  if (reason !== 'unsupported' && reason !== 'damaged') return reason;
  if (reason === 'damaged' ? hasUndecodedRawExtension(name) : hasRawImageExtension(name)) return 'raw';
  if (isGimpXcfFile({ name, type: '' })) return 'xcf';
  return isVectorFile({ name, type: '' }) ? 'drawing' : reason;
}

/** Why one file of several did not open, as a few words to stand beside its name. */
export const openFailureWords = (failure: OpenBatchFailure): string => OPEN_FAILURE_REASON[batchReason(failure)];

const OPEN_BATCH_NAMES_SHOWN = 3;

function namedList(names: readonly string[]): string {
  const shown = names.slice(0, OPEN_BATCH_NAMES_SHOWN);
  const more = names.length - shown.length;
  return more > 0 ? `${shown.join(', ')} and ${more.toString()} more` : shown.join(', ');
}

/**
 * One notice for a multi-file open: every file that did not open, named with its
 * reason, then any that opened as a smaller copy (that tab's own notice is hidden
 * as soon as the next tab opens).
 */
export function openBatchFailureMessage(failures: readonly OpenBatchFailure[], smallerCopies: readonly string[] = []): string {
  const clauses: string[] = [];
  if (failures.length > 0) {
    const list = namedList(failures.map((failure) => `${failure.name} (${openFailureWords(failure)})`));
    clauses.push(`${countNoun(failures.length, 'file')} ${failures.length === 1 ? 'was' : 'were'} not opened: ${list}.`);
  }
  if (smallerCopies.length > 0) {
    clauses.push(`${smallerCopies.length.toString()} opened as ${smallerCopies.length === 1 ? 'a smaller copy' : 'smaller copies'}: ${namedList(smallerCopies)}.`);
  }
  if (failures.length > 0) clauses.push('Your open work is unchanged.');
  return clauses.join(' ');
}

/**
 * A multi-file open publishes a new tab per good file. A notice filed under the
 * document active at drop time is hidden the moment the first tab opens, so a
 * batch outcome belongs to the application, with ordinary error timing.
 */
export const OPEN_BATCH_NOTICE_POLICY: NotificationPolicy = Object.freeze({
  ...operationNotificationPolicy(null, 'error'),
  subject: Object.freeze({ kind: 'application', key: 'file-open-batch' }),
});

/** Informational outcomes of the same gesture (scan limits, tab limit) share the subject. */
export const OPEN_BATCH_INFO_POLICY: NotificationPolicy = Object.freeze({
  ...operationNotificationPolicy(null, 'info'),
  subject: OPEN_BATCH_NOTICE_POLICY.subject,
});

export const OPEN_RASTER_OPEN_REPLACE_KEY = 'openraster-open';
export const OPEN_RASTER_LOOKS_DIFFERENT_SENTENCE = 'Its layers look different here than in the program that saved it.';
export const OPEN_RASTER_OPEN_FINISHED_PICTURE_LABEL = 'Open the Finished Picture';

/** Joins the OpenRaster open title, any existing warning, and the appearance-mismatch sentence into one notice. */
export function openRasterLooksDifferentMessage(fileName: string, warningSummary: string | null): string {
  if (!warningSummary) return `Opened ${fileName} · ${OPEN_RASTER_LOOKS_DIFFERENT_SENTENCE}`;
  const join = warningSummary.endsWith('.') ? ' ' : ' · ';
  return `Opened ${fileName} · ${warningSummary}${join}${OPEN_RASTER_LOOKS_DIFFERENT_SENTENCE}`;
}

/** File name for the merged preview PNG opened from an OpenRaster mismatch notice. */
export function openRasterFinishedPictureFileName(fileName: string): string {
  const base = fileName.replace(/(?:\.ora)+$/i, '') || 'OpenRaster';
  return `${base} (finished picture).png`;
}

export interface OpenRasterOpenNoticeOptions {
  readonly checkOpenRasterAppearance?: boolean;
  readonly recordRecent?: boolean;
  readonly onOpenFailure?: unknown;
  readonly executionGateAlreadyOwned?: boolean;
  readonly preserveHubOnOpen?: boolean;
}

/** Whether an OpenRaster open came from a person opening one file rather than batch, project, Ask or automation. */
export function shouldCheckOpenRasterAppearance(options: OpenRasterOpenNoticeOptions): boolean {
  if (options.checkOpenRasterAppearance !== undefined) return options.checkOpenRasterAppearance;
  return options.recordRecent !== false && !options.onOpenFailure && !options.executionGateAlreadyOwned && !options.preserveHubOnOpen;
}

/** Shows the OpenRaster open notice and, for single interactive opens, schedules the background appearance check. */
export function announceOpenRasterOpened(input: {
  readonly documentId: string;
  readonly revision: number;
  readonly fileName: string;
  readonly warningSummary: string | null;
  readonly mergedBytes: Uint8Array | undefined;
  readonly options: OpenRasterOpenNoticeOptions;
  readonly showToast: ShowNotification;
  readonly compositor: Pick<Compositor, 'captureCompositeSampleAsync' | 'caps'> | null;
  readonly openFinishedPicture?: (pngFile: File) => void;
}): void {
  const { documentId, revision, fileName, warningSummary, mergedBytes, options, showToast, compositor, openFinishedPicture } = input;
  const shouldCheck = Boolean(mergedBytes && shouldCheckOpenRasterAppearance(options));
  const openTone = warningSummary ? 'info' : 'success';
  showToast(
    warningSummary ? `Opened ${fileName} · ${warningSummary}` : `Opened ${fileName}`,
    openTone,
    undefined,
    undefined,
    shouldCheck ? { ...operationNotificationPolicy(documentId, openTone), replaceKey: OPEN_RASTER_OPEN_REPLACE_KEY } : undefined,
  );
  if (shouldCheck && mergedBytes) {
    void import('./openRasterLooksDifferent').then(({ scheduleOpenRasterAppearanceCheck }) => scheduleOpenRasterAppearanceCheck({
      documentId, revision, fileName, warningSummary, mergedBytes, showToast, compositor, openFinishedPicture,
    })).catch(() => undefined);
  }
}
