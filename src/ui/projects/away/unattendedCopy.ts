// Words for a run nobody started: the tick on the band, the Watch Folder popover and the schedule dialog, and the
// lines that say what the tick did.

export const UNATTENDED_COPY = {
  folderTick: (folder: string) => `Do this by itself when photos arrive in “${folder}”. It makes drafts only.`,
  scheduleTick: 'Let this run start by itself at the time you set. It makes drafts only, for photos that don’t have the look yet.',
  promise: 'Nothing is kept, sent or paid for without you.',
  saveFailed: 'That couldn’t be saved. Try again.',
  folderOn: (folder: string, look: string) => `New photos in “${folder}” get “${look}” by themselves, as drafts.`,
  waiting: (count: number) => (count === 1 ? '1 new photo is in the project and doesn’t have the Look yet.'
    : `${count.toLocaleString('en-US')} new photos are in the project and don’t have the Look yet.`),
  scheduleTickFirst: 'Tick the box to let a run start by itself.',
  scheduleNotTurnedOn: (look: string) => `“${look}” didn’t start. Open Schedule… and tick the box to let it run by itself.`,
  scheduleNothingNew: (look: string) => `“${look}” didn’t run: no new photos.`,
  detailsOn: (folder: string) => `New photos in “${folder}” get this look by themselves.`,
  turnOff: 'Turn Off',
} as const;
