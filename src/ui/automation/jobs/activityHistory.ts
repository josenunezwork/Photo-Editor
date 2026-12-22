const DAY_MS = 24 * 60 * 60 * 1000;

/** Midnight as a UTC day number, so a day is one step even across a clock change. */
function calendarDay(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;
}

/** One time form for every Activity row: "Today, 3:40 PM", "Yesterday, 3:40 PM", then the date; the year only when it differs. */
export function activityRowTime(at: number, now: number = Date.now()): string {
  if (!Number.isFinite(at) || Math.abs(at) > 8.64e15) return 'Time unavailable';
  const date = new Date(at);
  const today = new Date(now);
  const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const daysAgo = calendarDay(today) - calendarDay(date);
  if (daysAgo === 0) return `Today, ${time}`;
  if (daysAgo === 1) return `Yesterday, ${time}`;
  const day = date.toLocaleDateString(undefined, {
    month: 'short', day: 'numeric', ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' as const }),
  });
  return `${day}, ${time}`;
}
