import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';

// The development mailbox task names are recorded in the shared overlay proof's rows.
export const smbMailboxPhotoNames: readonly string[] = Object.freeze([
  '01-custom-door-engraving-black-filled-for-aluminum-4c-horizonta.jpg',
  '02-recessed-mounted-4c-horizontal-mailbox-6-door-high-unit-23-7.jpg',
  '03-surface-mounted-4c-horizontal-mailbox-unit-includes-3706d-cc.jpg',
  '04-free-standing-4c-horizontal-mailbox-unit-includes-3716s-czfu.jpg',
  '05-vertical-mailbox-3-doors-surface-mounted-usps-access.jpg',
  '06-traditional-mailbox-decorative-vertical-style.jpg',
  '07-rear-cover-locking-for-aluminum-mailbox-standard-system-with.jpg',
  '08-custom-plexiglass-window-for-receptacle.jpg',
  '09-deluxe-mailbox-post-2-sided-for-3-mailboxes-in-ground-mounte.jpg',
  '10-standard-pedestal-bolt-mounted-for-roadside-mailbox-and-mail.jpg',
  '11-flexible-grommet-for-cell-phone-charging-cables-factory-inst.jpg',
  '12-expansion-wedge-anchor-mounting-kit-to-install-courier-box-t.jpg',
  '13-vertical-mailbox-6-doors-recessed-mounted-usps-access.jpg',
  '14-thumb-latch-for-aluminum-mailbox-door.jpg',
  '15-4b-horizontal-mailbox-5-door-high-unit-15-a-doors-14-usable-.jpg',
  '16-4b-horizontal-mailbox-7-door-high-unit-21-a-doors-rear-loadi.jpg',
  '17-4b-horizontal-mailbox-6-door-high-unit-30-a-doors-rear-loadi.jpg',
  '18-aluminum-mailbox-6-doors-standard-system.jpg',
  '19-regency-decorative-cbu-includes-cbu-pedestal-cbu-top-and-ped.jpg',
  '20-thumb-latch-for-4b-horizontal-mailbox-door.jpg',
  '21-4c-horizontal-mailbox-enclosure-for-11-door-high-unit-single.jpg',
  '22-thumb-latch-option-for-mail-house.jpg',
  '23-aluminum-mailbox-1-door-rack-ladder-system.jpg',
  '24-tenant-parcel-lock-cylinder-for-outdoor-parcel-locker-door-w.jpg',
  '25-replacement-pedestal-for-cbu-3305-cbu-3308-and-cbu-3312.jpg',
  '26-expansion-wedge-anchor-pedestal-mounting-kit-to-install-pede.jpg',
  '27-free-standing-enclosure-for-19158-16-and-19158-20-recessed-m.jpg',
  '28-custom-door-engraving-regular-for-green-cluster-box-unit-and.jpg',
  '29-replacement-parcel-locker-door-and-tenant-lock-for-cluster-b.jpg',
  '30-replacement-parcel-locker-door-and-tenant-lock-for-standard-.jpg',
  '31-custom-door-engraving-regular-for-black-cluster-box-unit-and.jpg',
  '32-cell-phone-storage-locker-with-front-access-panel-5-door-hig.jpg',
  '33-replacement-door-and-lock-standard-b-size-for-cluster-box-un.jpg',
  '34-replacement-door-with-resettable-combination-lock-standard-a.jpg',
  '35-custom-window-engraving-on-clear-plastic-window-for-mail-ban.jpg',
  '36-numbers-self-adhesive-sheet-of-100-for-4b-horizontal-mailbox.jpg',
  '37-cluster-box-unit-pedestal-base-cover.jpg',
  '38-recessed-mounted-4c-horizontal-mailbox-11-door-high-unit-41-.jpg',
  '39-custom-maximum-height-recessed-mounted-4c-horizontal-mailbox.jpg',
  '40-spreader-2-wide-for-roadside-mailbox-and-mail-chest.jpg',
  '41-spreader-5-wide-with-2-supporting-arms-for-rural-mailboxes-a.jpg',
  '42-arm-kit-replacement-for-deluxe-post-for-2-roadside-mailboxes.jpg',
  '43-pedestal-for-5-door-high-surface-mounted-cell-phone-lockers.jpg',
]);

const heldOutPath = /hold[-_]?out|held[-_]?out/iu;
const lockerTaskFileName = 'lockers-task-files.json';

/** Keep the original 99-photo cohort and filename order when the photo bank is installed. */
export async function readSmbLockerPhotoNames(smbRoot: string): Promise<string[]> {
  const taskFile = process.env.GIMPSHOP_SMB_LOCKER_TASK_FILE || join(smbRoot, lockerTaskFileName);
  function requireDevelopmentPaths(...paths: string[]): void {
    if (!paths.some(path => heldOutPath.test(path))) return;
    throw new Error('The locker task file and photo root must be development paths.');
  }
  requireDevelopmentPaths(smbRoot, taskFile);
  const source = await realpath(taskFile).then(physicalTaskFile => {
    requireDevelopmentPaths(physicalTaskFile);
    return readFile(physicalTaskFile, 'utf8');
  }).catch((error: unknown) => {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      throw new Error(`Supply the 99 original locker filenames in ${taskFile}, or set GIMPSHOP_SMB_LOCKER_TASK_FILE to the task file.`);
    }
    throw error;
  });
  const names: unknown = JSON.parse(source);
  if (!Array.isArray(names) || names.length !== 99 || new Set(names).size !== 99
    || !names.every((name): name is string => typeof name === 'string'
      && /\.(?:jpe?g|png)$/iu.test(name) && name === name.trim()
      && !/[/:\\]/u.test(name) && !name.includes('\0') && !heldOutPath.test(name))) {
    throw new Error('The locker task file must contain 99 unique development image basenames.');
  }
  return names.sort();
}
