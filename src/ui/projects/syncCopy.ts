export const CLOUD_BACKUP_UNAVAILABLE = 'Cloud backup unavailable';
export const CLOUD_BACKUP_CHECKING = 'Checking Cloud backup…';
export const CLOUD_BACKUP_CHECK_FAILED = 'Cloud backup could not be checked.';
export const CLOUD_BACKUP_CHECK_RETRY = 'Retry checking Cloud backup';
export const CLOUD_PROJECTS_REFRESH_FAILED = 'Cloud projects could not be refreshed.';
export const CLOUD_PROJECT_DOWNLOAD_FAILED = 'This cloud project could not be downloaded.';
export const CLOUD_PROJECT_DELETE_FAILED = 'This cloud project could not be deleted.';
export const CLOUD_PROJECT_CONTENT_UNAVAILABLE =
  'Saved content is unavailable. This cloud project can only be deleted.';
export const CLOUD_PROJECT_CONTENT_UNAVAILABLE_LABEL = 'Content unavailable';
export const CLOUD_DOCUMENT_DOWNLOAD_FAILED = 'This cloud document could not be downloaded.';
export const CLOUD_DELETE_PENDING = 'Backup is off. The cloud copy still needs to be deleted.';
export const CLOUD_COPY_KEPT = 'Backup is off. A copy remains in your account.';
export const CLOUD_DELETE_COPY = 'Delete cloud copy';
export const CLOUD_RETRY_DELETE_COPY = 'Retry deleting cloud copy';
export const CLOUD_BACKUP_LOCAL_ONLY =
  'Off — this project stays on this device only. Turn on backup to keep a copy in your account and restore it on any device.';
export const CLOUD_REFRESHING = 'Refreshing cloud projects…';
export const CLOUD_REFRESH_LABEL = 'Refresh cloud projects';
export const CLOUD_ACTION_IN_PROGRESS = 'Cloud action in progress…';
export const CLOUD_BACKUP_IN_PROGRESS = 'Cloud backup is in progress…';
export const CLOUD_DOWNLOAD = 'Download';
export const CLOUD_DELETE_FROM_CLOUD = 'Delete from Cloud';
export const CLOUD_DELETE_FROM_CLOUD_TITLE = 'Delete From Cloud?';
export const CLOUD_BACKUP_HEADING = 'Cloud backup';
export const CLOUD_BACKUP_TOGGLE_LABEL = 'Back up this project to your account';
export const CLOUD_BACKUP_NOW = 'Back Up Now';
export const CLOUD_RETRY_BACKUP = 'Retry Backup';
export const CLOUD_RETRY_BACKUP_LABEL = 'Retry cloud backup';
export const CLOUD_DISMISS = 'Dismiss';
export const CLOUD_CANCEL = 'Cancel';
export const CLOUD_KEEP_COPY = 'Keep cloud copy';
export const CLOUD_TURN_OFF_TITLE = 'Turn Off Cloud Backup';

export const cloudBackupSrLabel = (label: string): string => 'Cloud backup: ' + label;
export const cloudDownloadLabel = (name: string): string => 'Download ' + name + ' from cloud';
export const cloudDeleteLabel = (name: string): string => 'Delete ' + name + ' from cloud';
export const cloudDeleteRemoteBody = (name: string): string =>
  'Permanently delete the cloud backup of “' +
  name +
  '”? This removes the stored copy and its files from your account. Copies already on other devices are untouched.';
export const cloudTurnOffBody = (name: string): string =>
  'Keep the cloud copy of “' + name + '”, or delete it? Your project stays on this device either way.';
export const cloudLinkedFilesNote = (count: number): string =>
  count === 1
    ? '1 photo is a linked file on this device and isn’t backed up. Save it in the project to include it.'
    : count.toString() +
      ' photos are linked files on this device and aren’t backed up. Save them in the project to include them.';
