const MIB = 1024 ** 2;
const GIB = 1024 ** 3;

function formatCount(count: number): string {
  const safe = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  return safe.toLocaleString('en-US');
}

function counted(count: number, singular: string, plural: string): string {
  const safe = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  return `${formatCount(safe)} ${safe === 1 ? singular : plural}`;
}

/** Binary GB with one decimal (or MB below 0.1 GB), matching projectMethodCopy.ts. */
export function formatRoomBytes(bytes: number): string {
  const safe = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (safe === 0) return '0 MB';
  const gigabytes = safe / GIB;
  return gigabytes >= 0.1 ? `${gigabytes.toFixed(1)} GB` : `${Math.max(1, Math.round(safe / MIB))} MB`;
}

/**
 * Words for the device storage limit on a project page. Every sentence names only what the job
 * numbers and Review's clear-stopped-runs action actually back.
 */
export const ROOM_COPY = Object.freeze({
  fitsAbout: (count: number) => `Room for about ${counted(count, 'more result', 'more results')} on this device.`,
  paused: 'Paused: this device has no room for more results. Nothing was dropped.',
  waiting: (count: number) => {
    const safe = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
    return `${formatCount(safe)} ${safe === 1 ? 'result is' : 'results are'} waiting.`;
  },
  makeRoom: 'Make Room…',
  makeRoomHelp: 'In Review you can clear the results of runs that were stopped. Nothing kept is touched.',
  others: (largestProjectName: string | null, projectCount: number, totalBytes: number) => {
    const size = formatRoomBytes(totalBytes);
    const safeCount = Number.isFinite(projectCount) ? Math.max(1, Math.floor(projectCount)) : 1;
    if (!largestProjectName) {
      return safeCount === 1
        ? `Results waiting in another project are using ${size}.`
        : `Results waiting in ${counted(safeCount, 'other project', 'other projects')} are using ${size}.`;
    }
    const extra = safeCount - 1;
    if (extra <= 0) return `Results waiting in “${largestProjectName}” are using ${size}.`;
    return `Results waiting in “${largestProjectName}” and ${counted(extra, 'other project', 'other projects')} are using ${size}.`;
  },
  openProject: (name: string) => `Open “${name}”`,
});
