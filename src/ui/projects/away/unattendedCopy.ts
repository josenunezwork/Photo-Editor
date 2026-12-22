// Words for a run nobody started: the tick on the band, the Watch Folder popover and the schedule dialog, and the
// lines that say what the tick did.

export const UNATTENDED_COPY = {
  folderTick: (folder: string) => `Run the look by itself when photos arrive in “${folder}”. It makes drafts only.`,
  scheduleTick: 'Let this run start by itself at the time you set. It makes drafts only, for photos that don’t have the look yet.',
  promise: 'Nothing is kept, sent or paid for without you.',
  saveFailed: 'That couldn’t be saved. Try again.',
  folderOn: (folder: string, look: string) => `New photos in “${folder}” get “${look}” by themselves, as drafts.`,
  /** The tick is off and nothing waits yet: what will happen to the next photo. */
  folderOff: (folder: string) => `New photos in “${folder}” are added to the project. The look doesn’t run on them by itself.`,
  /** The count is photos this folder has not started; the person may have run the Look on them by hand since. */
  waiting: (count: number) => (count === 1 ? '1 new photo is in the project. The look hasn’t started on it by itself.'
    : `${count.toLocaleString('en-US')} new photos are in the project. The look hasn’t started on them by itself.`),
  scheduleTickFirst: 'Tick the box to let a run start by itself.',
  scheduleNotTurnedOn: (look: string) => `“${look}” didn’t start. Open Schedule… and tick the box to let it run by itself.`,
  scheduleNeedsModel: (look: string) => `“${look}” didn’t start. It needed a download first.`,
  scheduleNothingNew: (look: string) => `“${look}” didn’t run: no new photos.`,
  detailsOn: (folder: string) => `New photos in “${folder}” get this look by themselves.`,
  /** The tick is on but the folder is paused or stopped, so nothing runs until it is resumed. */
  detailsPaused: (folder: string) => `“${folder}” isn’t being watched right now, so no look runs by itself.`,
  turnOff: 'Turn Off',
} as const;
