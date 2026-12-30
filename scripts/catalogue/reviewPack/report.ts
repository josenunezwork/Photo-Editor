import { join, sep } from 'node:path';
import { batchJson, batchRead } from '../batchJournal';
import { canonical, hash } from '../identity';
import { readReleaseWork, saveReleaseWork } from '../releaseReuse';
import { json } from '../storage';
import { ACCEPTED_BY, acceptedFolder, countsText, readRounds, reviewCounts, standingAnswers, type ReviewCounts, type ReviewRound, type Standing } from './accepted';
import { lockedRun, openReviewRun, type ReviewRun } from './runs';

export interface NamedPick { readonly name: string; readonly kind: 'agent' | 'person'; readonly files: Standing['files'] }
export interface NamedPicks { readonly acceptedBy?: NamedPick; readonly suggestedBy?: NamedPick }
const pick = (standing: Standing | undefined): NamedPicks => !standing ? {}
  : { [standing.state === 'accepted' ? 'acceptedBy' : 'suggestedBy']: { name: standing.by.name, kind: standing.by.kind, files: standing.files } };
const totals = ({ accepted, suggested }: ReviewCounts) => ({ ...(accepted.count ? { accepted } : {}), ...(suggested.count ? { suggested } : {}) });

type Report = Record<string, unknown> & { rows?: (Record<string, unknown> & { source: string })[] };
const without = <T extends Record<string, unknown>>(value: T, ...names: string[]) => Object.fromEntries(Object.entries(value).filter(([name]) => !names.includes(name))) as T;

// Never stamp a saved Look's receipt: it is verified byte-for-byte against its journal, so accepted-by.json is the only record there.
export async function stampReport(run: ReviewRun, rounds: readonly ReviewRound[]): Promise<ReviewCounts> {
  const standing = await standingAnswers(run, rounds), counts = reviewCounts(run, standing);
  if (run.kind === 'look') return counts;
  for (const folder of new Set(run.photos.map(photo => photo.folder))) {
    const own = run.photos.filter(photo => photo.folder === folder), prefix = folder === run.root ? '' : folder.slice(run.root.length + 1) + '/';
    await rewrite(folder, 'report.json', report => ({ ...without(report, 'accepted', 'suggested'), ...totals(reviewCounts({ photos: own }, new Map([...standing].filter(([source]) => own.some(photo => photo.source === source))))),
      rows: report.rows!.map(row => ({ ...without(row, 'acceptedBy', 'suggestedBy'), ...pick(standing.get(prefix + row.source)) })) }));
  }
  if (await batchRead(join(run.root, 'release-tree.json')).then(() => true, () => false)) {
    await rewrite(run.root, 'release-tree.json', report => ({ ...without(report, 'accepted', 'suggested'), ...totals(counts) }));
  }
  return counts;
}

async function rewrite(folder: string, name: string, change: (report: Report) => Report): Promise<void> {
  const bytes = await batchRead(join(folder, name)), report = JSON.parse(bytes.toString('utf8')) as Report, next = change(report);
  if (canonical(next) === canonical(report)) return;
  const work = name === 'report.json' ? await readReleaseWork(folder) : null;
  await batchJson(folder, name, next);
  if (work?.finished === hash(bytes)) await saveReleaseWork(folder, { ...work, finished: hash(json(next)) });
}

const answered = (out: string) => batchRead(join(out, ACCEPTED_BY)).then(() => true, () => false);

export async function refreshNamed(out: string): Promise<ReviewCounts | null> {
  if (!await answered(out)) return null;
  return lockedRun(out, async run => stampReport(run, await readRounds(run.root)));
}

export async function namedAnswers(out: string): Promise<ReadonlyMap<string, Standing>> {
  if (!await answered(out)) return new Map();
  const run = await openReviewRun(out);
  return standingAnswers(run, await readRounds(run.root));
}
export async function namedCounts(out: string): Promise<{ readonly counts: ReviewCounts; readonly text: string } | null> {
  if (!await answered(out)) return null;
  const run = await openReviewRun(out), counts = reviewCounts(run, await standingAnswers(run, await readRounds(run.root)));
  return { counts, text: countsText(counts) };
}
export type NamedAccept = Standing & { readonly filedIn: string };
export async function namedAccepts(out: string): Promise<ReadonlyMap<string, NamedAccept>> {
  return new Map([...await namedAnswers(out)].filter(([, item]) => item.state === 'accepted').map(([source, item]) => [source, { ...item, filedIn: acceptedFolder(item.by.name) }]));
}

export async function namedLookAccepts(photos: readonly { readonly source: string; readonly row: { readonly source: string; readonly status: string }; readonly run: { readonly destination: string } }[]) {
  const perRun = new Map<string, Awaited<ReturnType<typeof namedAccepts>>>(), found: (readonly [string, NamedAccept])[] = [];
  for (const { source, row, run } of photos) {
    let accepts = perRun.get(run.destination);
    if (!accepts) perRun.set(run.destination, accepts = await namedAccepts(run.destination));
    const named = row.status === 'written' ? undefined : accepts.get(row.source.split(sep).join('/'));
    if (named) found.push([source, named]);
  }
  return new Map(found);
}
