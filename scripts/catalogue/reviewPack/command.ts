/** `--review-pack`, `--answers` and their flags, the same for `catalogue:release` and `method run`. Imports only what `--help` can wait for. */
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { APP_SLUG } from '@/lib/brand';
import { AGENTS_MAY_ACCEPT, agentShell, NOTICE, PERSON_ONLY } from './trust';
import type { WithoutPicture } from './noPicture';
import type { ReviewPackResult } from './write';

export const REVIEW_PACK_USAGE = `--review-pack DIR  When the run is finished, also write a folder to review its stuck photos from: each photo beside its
  finished pictures, at most 60 photos, with some hidden checks among them. The tool sends nothing. Opening the folder
  in an agent does: it sends those photos to that agent's provider. Do that only when the owner asked you to.
  Photos in which this tool sees a person, or a room, are left out. Without this flag nothing is written.
  For a run that is finished, --out DIR --review-pack DIR is enough: nothing is run again.
--answers FILE --reviewer NAME (--owner-said "WORDS" | --person)  Record the answers to a pack, with --out and nothing
  else. It never starts the batch. An agent gives its own name and the owner's words; a person adds --person.
  An accepted photo is "Accepted by NAME", never Ready.${AGENTS_MAY_ACCEPT ? '' : ' For now an agent can only suggest: a person accepts.'}`;

const VALUES = ['--review-pack', '--answers', '--reviewer', '--owner-said'];
const RESERVED = ['ready', 'you', 'person', 'owner', 'engine', APP_SLUG, 'gimpshop', 'item'];

/** "Ready to sell", or "Ready" with a letter of another alphabet that looks the same. */
const looksReady = (name: string) => name.normalize('NFKD').toLowerCase().split(/[^\p{L}\p{M}]+/u)
  .some(word => word === 'ready' || /\p{Script=Latin}/u.test(word) && /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(word));

interface ReviewFlags { readonly pack?: string; readonly answers?: string; readonly reviewer?: string; readonly ownerSaid?: string; readonly person: boolean }

export function takeReviewFlags(args: readonly string[]): { rest: string[]; flags: ReviewFlags } {
  const rest: string[] = [], given = new Map<string, string>();
  for (let index = 0; index < args.length; index++) {
    const key = args[index]!;
    if (!VALUES.includes(key) && key !== '--person') { rest.push(key); continue; }
    const value = key === '--person' ? 'yes' : args[++index];
    if (given.has(key) || !value?.trim() || value.startsWith('--')) throw new Error('Repeated or missing value: ' + key);
    given.set(key, value.trim());
  }
  const [pack, answers, reviewer, ownerSaid] = VALUES.map(name => given.get(name)), person = given.has('--person');
  if (pack !== undefined && given.size > 1) throw new Error('--review-pack writes a pack and --answers records its answers. Use them in two commands.');
  if (answers === undefined && given.size > (pack === undefined ? 0 : 1)) throw new Error('--reviewer, --owner-said and --person go with --answers FILE.');
  if (answers !== undefined && reviewer === undefined) throw new Error('--answers needs --reviewer NAME: a photo is accepted by a name.');
  if (answers !== undefined && person === (ownerSaid !== undefined)) {
    throw new Error('Say who answers: an agent passes --owner-said "WORDS", what the owner of the photos told it in this session; a person passes --person.');
  }
  return { rest, flags: { ...(pack !== undefined ? { pack } : {}), ...(answers !== undefined ? { answers } : {}), ...(reviewer !== undefined ? { reviewer } : {}), ...(ownerSaid !== undefined ? { ownerSaid } : {}), person } };
}

/** The value of a flag of the command itself. */
const valueOf = (args: readonly string[], flag: string) => { const at = args.indexOf(flag); return at < 0 ? undefined : args[at + 1]; };

interface PersonCheck { readonly env: NodeJS.ProcessEnv; readonly terminal: boolean; readonly ask: (question: string) => Promise<string> }
const here: PersonCheck = { env: process.env, terminal: Boolean(process.stdin.isTTY && process.stderr.isTTY), ask: async question => {
  const { createInterface } = await import('node:readline/promises');
  const lines = createInterface({ input: process.stdin, output: process.stderr });
  try { return await lines.question(question); } finally { lines.close(); }
} };
/** `--person` skips every limit on agents, so an agent must not reach it by mistake. Told a lie, no check here can tell. */
export async function confirmPerson(name: string, at: PersonCheck = here): Promise<void> {
  if (agentShell(at.env) || !at.terminal) {
    throw new Error('--person is for a person at a terminal, and this command was started by an agent or a script. An agent answers under its own name, with --owner-said.');
  }
  if ((await at.ask(`Type yes if you are ${name} and looked at these pictures yourself: `)).trim().toLowerCase() !== 'yes') throw new Error('Not confirmed; nothing was recorded.');
}

/**
 * Takes the flags out of a command line; only the command that runs a batch has them. A refusal waits until `run`, so that
 * it is reported as the command reports its own.
 */
export function reviewStep(args: readonly string[], has = true) {
  let taken: ReturnType<typeof takeReviewFlags> = { rest: [...args], flags: { person: false } }, refused: unknown;
  try { if (has) taken = takeReviewFlags(args); } catch (error) { refused = error; }
  const { rest, flags } = taken, lines: string[] = [];
  let folder: string | undefined, failed = false;
  /**
   * After the batch: what named reviewers accepted earlier, and the pack when one was asked for. The fields go into the
   * command's own JSON; the lines are printed last. Empty when nobody uses either.
   */
  const add = async (out: string): Promise<{ reviewPack?: ReviewPackResult; accepted?: unknown; suggested?: unknown }> => {
    const [{ refreshNamed }, { countsText }] = await Promise.all([import('./report'), import('./accepted')]);
    const counts = await refreshNamed(resolve(out));
    if (counts) lines.push(countsText(counts));
    let reviewPack: ReviewPackResult | undefined;
    if (folder !== undefined) {
      const [{ writeReviewPack }, { lockedRun }, { personFinder }] = await Promise.all([import('./write'), import('./runs'), import('./people')]), dir = folder;
      reviewPack = await lockedRun(resolve(out), async run => {
        const people = personFinder(run);
        try { return await writeReviewPack(run, dir, people, line => console.error(line), agentShell()); } finally { await people.close(); }
      });
      lines.push(...packText(reviewPack));
    }
    return { ...(reviewPack ? { reviewPack } : {}), ...(counts?.accepted.count ? { accepted: counts.accepted } : {}), ...(counts?.suggested.count ? { suggested: counts.suggested } : {}) };
  };
  // The batch is finished by then, so a pack that could not be written must not hide its result.
  const after = (out: string) => add(out).catch((error: Error): Awaited<ReturnType<typeof add>> => {
    failed = true;
    lines.push('The batch is finished, but its review step is not: ' + error.message);
    return {};
  });
  /** The pack of a run that is finished. Every photo and picture that goes in is still checked against the run's own record. */
  const packOnly = async (dir: string) => {
    const out = onlyOut(rest, '--review-pack without --in reads a finished run and starts nothing: pass only --out and --review-pack, or the whole command of the run.');
    console.error(NOTICE);
    const [{ packFolder }, { openReviewRun }] = await Promise.all([import('./write'), import('./runs')]), { root, inputs } = await openReviewRun(out);
    folder = await packFolder(dir, [root, ...inputs]);
    console.log(JSON.stringify({ schema: 'review-pack-written-v1', localOnly: true, providerRequests: 0, providerSpend: 0, ...await add(root) }));
    for (const line of lines) console.error(line);
  };
  return {
    /** The arguments that are the command's own. */
    rest: rest as readonly string[],

    /** Records answers instead of running the batch, or checks where the pack goes and runs it. */
    async run(batch: () => Promise<void>): Promise<void> {
      if (refused) throw refused;
      if (flags.answers !== undefined) { process.exitCode = await answer(rest, flags); return; }
      if (flags.pack !== undefined && !rest.includes('--in')) { await packOnly(flags.pack); return; }
      if (flags.pack !== undefined) {
        const clash = ['--dry-run', '--fresh', '--layer-program'].find(flag => rest.includes(flag));
        if (clash) throw new Error(`--review-pack cannot be combined with ${clash}.`);
        console.error(NOTICE);
        const { packFolder } = await import('./write');
        folder = await packFolder(flags.pack, ['--in', '--out'].flatMap(flag => valueOf(rest, flag) ?? []));
      }
      await batch();
      for (const line of lines) console.error(line);
      if (failed) process.exitCode = 1;
    },

    after,
    /** `after` for a release: its report as it is on disk now, and the pack's own words before everything else. */
    async release<T extends object>(out: string, report: T, name: string): Promise<T> {
      if ('complete' in report && report.complete !== true) {
        if (folder !== undefined) lines.push('No review pack: the release is not finished.');
        return report;
      }
      const { reviewPack, ...named } = await after(out);
      const now = Object.keys(named).length ? JSON.parse(await readFile(join(resolve(out), name), 'utf8')) as T : report;
      return { ...(reviewPack ? { reviewPack } : {}), ...now };
    },
  };
}

const NAMED = 5;
const withoutPictureText = (groups: readonly WithoutPicture[]): string[] => groups.map(({ why, next, photos }) =>
  `No picture for ${photos.slice(0, NAMED).join(', ')}${photos.length > NAMED ? ` and ${photos.length - NAMED} more` : ''}: ${why} ${next}`);

function packText({ dir, items, bytes, checked, leftOut, withoutPicture, personOnly }: ReviewPackResult): string[] {
  const left = [[leftOut.personOrRoom, 'that show a person or a room'], [leftOut.noPicture, 'without a finished picture'], [leftOut.unreadable, 'that changed or cannot be read, so run the batch again'], [leftOut.lookedAtTwice, 'looked at twice already'], [leftOut.seenByAgent, 'only for a person now, because an agent has had its look'], [leftOut.nextPack, 'for the next pack, after this one is answered']] as const;
  const why = withoutPictureText(withoutPicture);
  const missing = left.filter(([count]) => count).map(([count, why]) => `${count} ${why}`), rest = missing.length ? ` Not in it: ${missing.join(', ')}.` : '';
  if (dir === null) return [`No review pack: there is no stuck photo ${leftOut.seenByAgent ? 'left for an agent ' : ''}to look at.${rest}`, ...why];
  return [NOTICE, `Review pack: ${items} items, ${(bytes / 1e6).toFixed(1)} MB, in ${dir}.${rest} Delete the folder when you no longer need it.`,
    ...(personOnly ? [PERSON_ONLY] : checked ? [] : ['There are too few Ready pictures left for hidden checks, so an agent\'s answers to this pack can only be suggestions.']), ...why];
}

/** The run folder, when the command's own arguments name nothing else. */
function onlyOut(rest: readonly string[], otherwise: string): string {
  const own = rest.filter(arg => arg !== '--');
  if (own[0] === 'run') own.shift();
  if (own.length !== 2 || own[0] !== '--out' || !own[1]) throw new Error(otherwise);
  return resolve(own[1]);
}

async function answer(rest: readonly string[], { answers, reviewer, ownerSaid, person }: ReviewFlags): Promise<number> {
  const out = onlyOut(rest, '--answers reads a finished run and starts nothing: pass only --out, --answers, --reviewer and --owner-said or --person.');
  if (!/^\p{L}[\p{L}\p{M}\p{N} .-]{0,39}$/u.test(reviewer!)) throw new Error('--reviewer takes a name: a letter, then up to 39 letters, digits, spaces, dots or dashes.');
  const [{ recordAnswers, answersText }, { countsText, reviewerId }] = await Promise.all([import('./answers'), import('./accepted')]);
  if (RESERVED.includes(reviewerId(reviewer!)) || looksReady(reviewer!)) throw new Error(`--reviewer ${reviewer} says nothing about who looked. Use a name.`);
  if (person) await confirmPerson(reviewer!);
  const recorded = await recordAnswers({ out, file: resolve(answers!), reviewer: { name: reviewer!, kind: person ? 'person' : 'agent' }, ...(ownerSaid !== undefined ? { ownerSaid } : {}) });
  const { round, replayed, counts, missing, unknown } = recorded;
  console.log(JSON.stringify({ schema: 'review-recorded-v1', localOnly: true, providerRequests: 0, providerSpend: 0, reviewer: round.reviewer, effect: round.effect, check: round.check, replayed,
    picked: round.photos.filter(photo => photo.answer === 'candidate').length, void: round.void, missing, unknown, ...(recorded.firstAccepts ? { firstAccepts: recorded.firstAccepts } : {}), ...counts }));
  for (const line of [...answersText(recorded), countsText(counts)]) console.error(line);
  return counts.left ? 2 : 0;
}
