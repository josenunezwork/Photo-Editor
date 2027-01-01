export const SLOW_UNIT_FILES: string;
export const SLOW_FILE_MS: number;
export function readDurations(path: string): Record<string, number>;
export function slowestTimes(records: Record<string, number>[], exists: (file: string) => boolean): Record<string, number>;
