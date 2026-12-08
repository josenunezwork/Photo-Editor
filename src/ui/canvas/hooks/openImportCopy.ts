/** Native picker descriptors and file-route messages share one supported-format contract. */
import { countNoun } from '@/lib/shell/copyFormat';
import { operationNotificationPolicy, type NotificationPolicy } from '@/lib/platform/notifications';
import { FOREIGN_IMAGE_EXTENSIONS } from '@/lib/image/foreignImageFormat';
import { RASTER_IMAGE_EXTENSIONS } from '@/lib/image/openableImageFile';
export const OPEN_FILE_ACCEPT_TYPES: FilePickerAcceptType[] = [
  { description: 'Images', accept: { 'image/*': [...RASTER_IMAGE_EXTENSIONS, ...FOREIGN_IMAGE_EXTENSIONS] as `.${string}`[] } },
  { description: 'GIMPshop documents', accept: { 'application/x-gimpshop': ['.gimpshop'] } },
  { description: 'OpenRaster documents', accept: { 'image/openraster': ['.ora'] } },
  { description: 'Photoshop documents', accept: { 'image/vnd.adobe.photoshop': ['.psd', '.psb'] } },
  { description: 'GIMPshop projects', accept: { 'application/x-gimpshop-project': ['.gimpshoproj'] } },
];

/** HTML accepts a comma-separated string, unlike File System Access descriptors. */
export const OPEN_FILE_INPUT_ACCEPT = '.gimpshoproj,.gimpshop,.ora,.psd,.psb,application/x-gimpshop-project,application/x-gimpshop,image/openraster,image/vnd.adobe.photoshop,image/png,image/jpeg,image/webp,.avif,.heic,.heif,.hif,.tif,.tiff,image/avif,image/heic,image/heif,image/tiff,image/*';

export const UNSUPPORTED_OPEN_FILE_MESSAGE = 'This file type can’t be opened. Try a JPEG, PNG, WebP, HEIC or TIFF photo, or a GIMPshop, Photoshop or OpenRaster file.';

export const PLACE_IMAGE_UNAVAILABLE_MESSAGE = 'The image could not be placed.';

export function recentAccessFallbackMessage(name: string): string {
  return `Could not reopen “${name}” automatically. Choose the file again.`;
}

export type OpenFailureReason = 'unsupported' | 'damaged' | 'too-large';

export interface OpenBatchFailure {
  readonly name: string;
  readonly reason: OpenFailureReason;
}

const OPEN_FAILURE_REASON: Record<OpenFailureReason, string> = {
  unsupported: 'not a photo',
  damaged: 'empty or damaged',
  'too-large': 'too large for this device',
};

const OPEN_BATCH_NAMES_SHOWN = 3;

/** One notice for every file of a multi-file open that did not open, named with its reason. */
export function openBatchFailureMessage(failures: readonly OpenBatchFailure[]): string {
  const named = failures.slice(0, OPEN_BATCH_NAMES_SHOWN).map(({ name, reason }) => `${name} (${OPEN_FAILURE_REASON[reason]})`);
  const more = failures.length - named.length;
  const list = more > 0 ? `${named.join(', ')} and ${more.toString()} more` : named.join(', ');
  return `${countNoun(failures.length, 'file')} ${failures.length === 1 ? 'was' : 'were'} not opened: ${list}. Your open work is unchanged.`;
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
