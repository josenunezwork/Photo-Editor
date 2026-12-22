import { NO_TIME, exactTimeTitle } from '@/lib/shell/timeFormat';

export function automationJobEarliestStartTime(value: number): string {
  if (exactTimeTitle(value) === undefined) return NO_TIME;
  return new Date(value).toLocaleString(undefined, {
    year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit',
    second: '2-digit', timeZoneName: 'longOffset', hour12: false,
  });
}
