/** The small photos that a run without a person finished: their own sentence, their own list, and when a run makes them. */
import { join } from 'node:path';
import { heldForSize } from '@/lib/automation/generalImage/methodSmallPhoto';
import { isRecord } from '@/lib/guards';
import type { LayoutTransform } from '@/lib/marketplace/layout';
import { batchRead } from './batchJournal';
import { isCatalogueSourceFileName } from './catalogueFolderInput';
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

/** Under this share of the frame two judges refused a product beside photos that fill 85%; from 66% up they took it. */
const LOOKS_SMALL_PERCENT = 60;

/** Whether a run holds more than one photo. */
export const isPhotoSet = (names: Iterable<string>): boolean => [...names].filter(isCatalogueSourceFileName).length > 1;

/** Says only what this picture shows, and whether it has others beside it. What those fill is known when the run ends: `othersFill`. */
export function standsSmallerVerdict(row: Pick<MethodRunRow, 'standsSmaller' | 'execution'>, hasOthers: boolean): { verdict: 'look'; reason: string } | null {
  if (!row.standsSmaller) return null;
  const { why, scale, fills, asked, pastLook } = row.standsSmaller, times = scale.toFixed(2);
  const share = why !== 'enlarged' && percent(fills) === percent(asked) ? (fills * 100).toFixed(1) + '%' : percent(fills);
  const reason = why === 'enlarged' ? `Finished, but enlarged ${times} times to fill ${share} of the frame, so it may look soft.`
    : times === '1.00' ? `Finished, but it stands smaller: at its own size the product fills only ${share} of the frame.`
      : `Finished, but it stands smaller: enlarged ${times} times, the product still fills only ${share} of the frame.${pastLook ? ' It may look soft.' : ''}`;
  const small = why === 'stands-smaller' && Math.round(fills * 100) < LOOKS_SMALL_PERCENT
    ? ` It will look small${hasOthers ? ' beside the others' : ''}: a larger photo is better.` : '';
  return { verdict: 'look', reason: reason + alsoSeen(row.execution) + small };
}

/** The middle of what the products in the finished photos really fill, or null when the run finished none without a question. */
export function othersFill(rows: readonly MethodRunRow[]): number | null {
  const shares = rows.flatMap(({ status, execution }) => {
    const derived = status === 'written' && isRecord(execution) ? execution.derived : undefined;
    if (!isRecord(derived) || !isRecord(derived.transform)) return [];
    const { placedBox: box, canvas } = derived.transform as unknown as LayoutTransform;
    return [Math.max((box.right - box.left) / canvas.width, (box.bottom - box.top) / canvas.height)];
  }).sort((a, b) => a - b), middle = shares.length >> 1;
  return !shares.length ? null : shares.length % 2 ? shares[middle]! : (shares[middle - 1]! + shares[middle]!) / 2;
}

const finished = (rows: readonly MethodRunRow[]) => rows.flatMap(({ source, standsSmaller }) => standsSmaller ? [{ source, ...standsSmaller }] : []);

export function standsSmallerNote(rows: readonly MethodRunRow[]): string | null {
  const made = finished(rows), smaller = made.filter(({ why }) => why === 'stands-smaller'), enlarged = made.length - smaller.length;
  const held = rows.filter(row => heldForSize({ status: row.status, receipt: row })).length, others = othersFill(rows);
  const soft = smaller.filter(({ pastLook }) => pastLook), most = Math.max(...soft.map(({ scale }) => scale)).toFixed(2);
  const softOnes = smaller.length === 1 ? 'It was' : soft.length === smaller.length ? 'All were' : soft.length === 1 ? '1 of them was' : `${soft.length} of them were`;
  const beside = others === null ? '' : `, the others ${percent(others)}`;
  const lines = [
    ...(smaller.length ? [`${photos(smaller.length)} finished, but ${smaller.length === 1 ? 'it stands' : 'they stand'} smaller: the product fills ${range(smaller.map(({ fills }) => fills))} of the frame${beside}.`] : []),
    ...(soft.length ? [`${softOnes} enlarged more than the Look allows, up to ${most} times, and may look soft.`] : []),
    ...(enlarged ? [`${photos(enlarged)} finished at the size the Look asks for, but enlarged more than it allows, so ${enlarged === 1 ? 'it' : 'they'} may look soft.`] : []),
    ...(made.length ? [`${made.length === 1 ? 'It is not counted as Ready: see it' : 'None of them counts as Ready: see them'} in needs-check.html, and accept or refuse each with --review-pack. `
      + 'With --small-photos ask such a photo is held instead.'] : []),
    ...(held ? [`${photos(held)} still held: even at the largest size allowed the product is too small.`] : []),
  ];
  return lines.join(' ') || null;
}

/** Nothing for a run that asks, so that its receipt stays byte for byte what it was. */
export function standsSmallerReport(rows: readonly MethodRunRow[], on: boolean | undefined) {
  if (!on) return {};
  const made = finished(rows), note = standsSmallerNote(rows), others = othersFill(rows);
  return { standsSmaller: { count: made.length, ...(others === null ? {} : { othersFill: Math.round(others * 10_000) / 10_000 }), photos: made }, ...(note ? { notes: [note] } : {}) };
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
