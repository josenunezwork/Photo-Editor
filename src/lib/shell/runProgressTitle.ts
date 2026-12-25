import { GENERAL_IMAGE_AWAY_TITLE_PREFIX } from './awayTitlePrefix';

const TITLE_PROGRESS = /^\d{1,3}% · /u;

/** The tab title led by how far the work is (`42% · `), after Ask's ready marker; `null` takes only that part away. */
export function titleWithRunProgress(title: string, counts: { readonly done: number; readonly total: number } | null): string {
  const ready = title.startsWith(GENERAL_IMAGE_AWAY_TITLE_PREFIX) ? GENERAL_IMAGE_AWAY_TITLE_PREFIX : '';
  const base = title.slice(ready.length).replace(TITLE_PROGRESS, '');
  if (!counts || counts.total <= 0) return `${ready}${base}`;
  return `${ready}${Math.floor((Math.min(counts.done, counts.total) / counts.total) * 100)}% · ${base}`;
}
