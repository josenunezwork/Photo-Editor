import { existsSync } from 'node:fs';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { APP_SHORT_NAME } from '@/lib/brand';
import { isRecord } from '@/lib/guards';
import { batchRead, missing } from '../batchJournal';
import { canonical, hash } from '../identity';
import { atomic } from '../storage';
import type { ReviewRound } from './accepted';
import type { ReviewRun } from './runs';
import type { PackTruth } from './truth';

/** How many of the first pictures that agents accept on a computer its owner should see for themselves. */
const FIRST = 30;
export interface FirstAccepts { readonly page: string; readonly count: number; readonly of: number }
interface Entry { readonly at: string; readonly name: string; readonly source: string; readonly run: string; readonly kind: ReviewRun['kind']; readonly key: string }

/**
 * One place for all runs, where a person looks for pictures. The copies are those of the pack, so they outlive it and the run.
 * A computer that kept some under the app's old name goes on there: the first ones count over all runs.
 */
const folderHere = () => {
  const [now, before] = [APP_SHORT_NAME, 'GIMPshop'].map(app => join(homedir(), 'Pictures', app, 'First agent accepts')) as [string, string];
  return existsSync(before) ? before : now;
};

async function readEntries(folder: string): Promise<Entry[]> {
  const entries: Entry[] = [];
  for (const name of (await readdir(folder)).filter(name => /^[0-9a-f]{16}\.json$/u.test(name))) {
    const value: unknown = await batchRead(join(folder, name)).then(bytes => JSON.parse(bytes.toString('utf8')) as unknown).catch(() => null);
    if (!isRecord(value) || ![value.at, value.name, value.source, value.run, value.kind].every(item => typeof item === 'string')) throw new Error(`${join(folder, name)} cannot be read. Nothing was recorded.`);
    entries.push({ ...value as unknown as Entry, key: name.slice(0, 16) });
  }
  return entries.sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : a.key < b.key ? -1 : 1);
}

/**
 * Keeps what the agent accepted in this round, photo and picture, until there are 30. It runs before the round is recorded,
 * so an accept that cannot be shown to the owner is not recorded either. The same photo and picture count once, whatever pack or copy of a run they come from.
 */
export async function keepFirstAccepts(run: ReviewRun, round: ReviewRound, truth: PackTruth, dir: string): Promise<FirstAccepts> {
  const folder = folderHere();
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const known = new Set((await readEntries(folder)).map(({ key }) => key));
  for (const { source, sourceSha256, files } of round.photos) {
    if (!files || known.size >= FIRST) continue;
    const item = truth.items.find(entry => !entry.check && entry.source === source)!, at = item.candidates.findIndex(candidate => canonical(candidate.files) === canonical(files));
    const key = hash(canonical([sourceSha256, files.map(({ sha256 }) => sha256)])).slice(0, 16);
    if (known.has(key)) continue;
    for (const [from, sha256, to] of [['photo', item.photo, 'photo'], [String(at + 1), item.candidates[at]!.shown, 'picture']] as const) {
      const bytes = await batchRead(join(dir, item.item, from + '.jpg'));
      if (hash(bytes) !== sha256) throw new Error('A picture of the pack changed meanwhile. Nothing was recorded.');
      await writeFile(join(folder, `${key}-${to}.jpg`), bytes);
    }
    await atomic(folder, key + '.json', { at: round.at, name: round.reviewer.name, source, run: run.root, kind: run.kind });
    known.add(key);
  }
  const entries = await readEntries(folder), page = join(folder, 'index.html');
  await atomic(folder, 'index.html', pageText(entries));
  return { page, count: entries.length, of: FIRST };
}

/** What is kept already, for a command that adds nothing. Null when the owner has deleted it. */
export async function firstAcceptsHere(): Promise<FirstAccepts | null> {
  const folder = folderHere();
  const entries = await readEntries(folder).catch(error => { if (missing(error)) return null; throw error; });
  return entries?.length ? { page: join(folder, 'index.html'), count: entries.length, of: FIRST } : null;
}

const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
/** The day where the owner is, not in Greenwich. */
const dayHere = (at: string) => { const day = new Date(at); return [day.getFullYear(), day.getMonth() + 1, day.getDate()].map(part => String(part).padStart(2, '0')).join('-'); };
const pageText = (entries: readonly Entry[]) => `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>First agent accepts</title>
<style>
:root { color-scheme: light dark; font: 15px/1.45 system-ui, sans-serif }
body { max-width: 1200px; margin: 0 auto; padding: 32px 24px }
h1 { font-size: 24px; margin: 0 0 4px } header p { margin: 0 0 28px; opacity: .75; max-width: 70ch }
article { border-top: 1px solid #8885; padding: 20px 0 28px }
h2 { font-size: 16px; margin: 0; overflow-wrap: anywhere } h2 span { opacity: .6; font-weight: 400; margin-right: 8px }
.by { margin: 2px 0 12px; opacity: .75; font-size: 13px; overflow-wrap: anywhere }
.no { margin: 12px 0 0; font-size: 13px } code { font: 12px ui-monospace, Menlo, monospace; overflow-wrap: anywhere; user-select: all }
.pair { display: grid; grid-template-columns: 1fr 1fr; gap: 16px }
figure { margin: 0 } figcaption { font-size: 13px; opacity: .75; margin-bottom: 6px }
img { display: block; width: 100%; height: min(60vh, 560px); object-fit: contain; background: #c8c8c8; border-radius: 8px }
</style>
<header><h1>First pictures accepted by an agent</h1>
<p>${entries.length} of ${FIRST}. Is each picture good enough to publish? Your answer always beats the agent’s.
This page keeps every picture, also one that stopped counting later: when an agent failed a check in the same run, or you decided otherwise.</p></header>
${entries.map(({ at, name, source, run, kind, key }, index) => `<article><h2><span>${index + 1}</span>${escaped(source)}</h2>
<p class="by">Accepted by ${escaped(name)} on ${dayHere(at)} in ${escaped(run)}</p>
<div class="pair">${[['photo', 'Photo'], ['picture', 'Accepted picture']].map(([file, label]) => `<figure><figcaption>${label}</figcaption><a href="${key}-${file}.jpg"><img src="${key}-${file}.jpg" alt="${label}"></a></figure>`).join('')}</div>
<p class="no">Not good? ${kind === 'release' ? `Reject it on the review page: <code>${escaped(`npm run catalogue:review -- --release '${run.replaceAll("'", "'\\''")}'`)}</code>` : 'Answer <code>none</code> for it in the answers file of its pack, and record that with <code>--person</code>.'}</p></article>`).join('\n')}
</html>
`;
