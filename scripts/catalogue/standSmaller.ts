/** The small photos that a run without a person finished: their own sentence, their own list, and when a run makes them. */
import { join } from 'node:path';
import type { StandsSmaller } from '@/lib/automation/generalImage/methodRunAnswers';
import { heldForSize } from '@/lib/automation/generalImage/methodSmallPhoto';
import { isRecord } from '@/lib/guards';
import { batchRead } from './batchJournal';
import type { MethodRunRow } from './methodRun';

const percent = (share: number) => `${Math.round(share * 100)}%`;
const photos = (count: number) => `${count} small photo${count === 1 ? '' : 's'}`;
const range = (shares: readonly number[]) => {
  const low = percent(Math.min(...shares)), high = percent(Math.max(...shares));
  return low === high ? low : `${low} to ${high}`;
};

/** What a pass says beside the picture is lost when the row is no pass, so it is said here. */
function alsoSeen(execution: unknown): string {
  if (!isRecord(execution)) return '';
  const { replacementLogoVisibility: logo, logoSeen } = execution;
  return (isRecord(logo) && Number(logo.lowContrastFraction) > 0 ? ' Part of the new logo blends into the background.' : '')
    + (typeof logoSeen === 'string' && logoSeen !== 'none' ? ' Something at the product may be a logo.' : '');
}

export function standsSmallerVerdict(row: Pick<MethodRunRow, 'standsSmaller' | 'execution'>): { verdict: 'look'; reason: string } | null {
  if (!row.standsSmaller) return null;
  const { why, scale, fills, others, othersVary } = row.standsSmaller;
  const reason = why === 'enlarged'
    ? `Finished, but enlarged ${scale.toFixed(2)} times to fill ${percent(fills)} of the frame like the others, so it may look soft.`
    : `Finished, but it stands smaller: the product fills ${percent(fills)} of the frame, the others ${othersVary ? 'up to ' : ''}${percent(others)}.`;
  return { verdict: 'look', reason: reason + alsoSeen(row.execution) };
}

const finished = (rows: readonly MethodRunRow[]) => rows.flatMap(({ source, standsSmaller }) => standsSmaller ? [{ source, ...standsSmaller }] : []);

export function standsSmallerNote(rows: readonly MethodRunRow[]): string | null {
  const made = finished(rows), smaller = made.filter(({ why }) => why === 'stands-smaller'), enlarged = made.length - smaller.length;
  const held = rows.filter(row => heldForSize({ status: row.status, receipt: row })).length;
  const lines = [
    ...(smaller.length ? [`${photos(smaller.length)} finished, but ${smaller.length === 1 ? 'it stands' : 'they stand'} smaller: the product fills ${range(smaller.map(({ fills }) => fills))} of the frame, `
      + `the others ${smaller[0]!.othersVary ? 'up to ' : ''}${percent(smaller[0]!.others)}.`] : []),
    ...(enlarged ? [`${photos(enlarged)} finished, but enlarged more than the Look allows, so ${enlarged === 1 ? 'it' : 'they'} may look soft.`] : []),
    ...(made.length ? [`${made.length === 1 ? 'It is not counted as Ready: see it' : 'None of them counts as Ready: see them'} in needs-check.html, and accept or refuse each with --review-pack. `
      + 'With --small-photos ask such a photo is held instead.'] : []),
    ...(held ? [`${photos(held)} still held: even at the largest size allowed the product is too small.`] : []),
  ];
  return lines.join(' ') || null;
}

/** Nothing for a run that asks, so that its receipt stays byte for byte what it was. */
export function standsSmallerReport(rows: readonly MethodRunRow[], on: boolean | undefined) {
  if (!on) return {};
  const made = finished(rows), note = standsSmallerNote(rows);
  return { standsSmaller: { count: made.length, photos: made }, ...(note ? { notes: [note] } : {}) };
}

/**
 * Whether the command finishes small photos when it was given no answer about them. A folder goes on the way it was begun, so
 * the same command never makes all its photos again for this; `--fresh` begins anew.
 */
export async function finishesUnasked(out: string, fresh: boolean): Promise<boolean> {
  if (fresh) return true;
  const saved = await batchRead(join(out, 'run.json')).then(bytes => JSON.parse(bytes.toString('utf8')) as unknown, () => null).catch(() => null);
  return !isRecord(saved) || saved.standSmaller === true;
}
