import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { batchInput, refuseHeldOutPath } from './batchJournal';
import { answerRelease, writeReleaseReview, type ReleaseAnswers } from './catalogueReleaseReview';
import { refreshNamed } from './reviewPack/report';
import { agentShell } from './reviewPack/trust';
import { releaseRoot } from './releaseState';
import { message } from './storage';

export const RELEASE_REVIEW_USAGE = `npm run catalogue:review -- --release DIR [--answers FILE | --accept PHOTO ... --reject PHOTO ...]

Writes review.html and review.json in a finished catalogue release folder (or in every folder of a --recursive
release): what each photo released, by which route, and why held photos were held, with the finished draft of a held
photo beside its original. Local only: reads the release folder and its originals, writes nothing outside the release
folder, sends nothing anywhere.

Accept or reject pictures on the page, press Save answers, and run the command it shows. Or name photos here:
--accept PHOTO, --reject PHOTO  Record your answer about the picture the last sheet showed. Repeat for more photos.
                A coding agent cannot use --accept: it would be saved as yours.
--answers FILE  Record the answers saved by the page, or carry over another release's
                review-decisions.json. An answer you gave in this release is replaced only when the page showed it.
Answers are kept in one review-decisions.json at the top of the release; catalogue:package follows them. An answer is
about the exact picture you saw and counts for every identical copy: if the picture changes, you are asked again. Exit 2 when some answers could not be recorded.`;

export function parseReleaseReviewArgs(args: readonly string[]): { release: string; answers?: ReleaseAnswers } | 'help' {
  let release: string | undefined, file: string | undefined;
  const accept: string[] = [], reject: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const key = args[i]!;
    if (key === '--') continue;
    if (key === '--help' || key === '-h') return 'help';
    const value = args[++i];
    const repeated = key === '--release' ? release !== undefined : key === '--answers' && file !== undefined;
    if (!['--release', '--answers', '--accept', '--reject'].includes(key) || repeated || !value || value.startsWith('--')) throw new Error('Unknown, repeated or missing argument: ' + key);
    if (key === '--release') release = refuseHeldOutPath(resolve(value));
    else if (key === '--answers') file = refuseHeldOutPath(resolve(value));
    else (key === '--accept' ? accept : reject).push(refuseHeldOutPath(value));
  }
  if (!release) throw new Error('--release is required.');
  const both = accept.find(source => reject.includes(source));
  if (both !== undefined) throw new Error('Both accepted and rejected: ' + both);
  if (file !== undefined && accept.length + reject.length) throw new Error('Pass either --answers or --accept and --reject.');
  return { release, ...(file !== undefined || accept.length + reject.length ? { answers: { accept, reject, ...(file !== undefined ? { file } : {}) } } : {}) };
}

/** An accept typed here is saved as the owner's own, so an agent must not type it: it would skip the hidden checks and the name. */
const AGENT_ACCEPTS = 'An accept given here is recorded as the owner\'s own, and this command was started by an agent. Nothing was recorded. '
  + 'The owner can accept on the review page and pass its file with --answers. An agent answers under its own name: catalogue:release --review-pack DIR, then --answers.';

export async function main(args: readonly string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  let parsed: ReturnType<typeof parseReleaseReviewArgs>;
  try { parsed = parseReleaseReviewArgs(args); }
  catch (error) { console.error(message(error) + '\n\n' + RELEASE_REVIEW_USAGE); return 64; }
  if (parsed === 'help') { console.log(RELEASE_REVIEW_USAGE); return 0; }
  try {
    if (parsed.answers?.accept?.length && agentShell(env)) { console.error(AGENT_ACCEPTS); return 1; }
    const outcome = parsed.answers && await answerRelease(parsed.release, parsed.answers);
    if (outcome) {
      console.log(`Recorded ${outcome.recorded.length} answer(s).`);
      for (const { source, why } of outcome.refused) console.error(`Not recorded: ${source} (${why})`);
    }
    // The person's answers stand above a named reviewer's, so the reports may say something else now.
    await refreshNamed(await releaseRoot(await batchInput(parsed.release)));
    const written = await writeReleaseReview(parsed.release);
    if (!written.length) console.error('No release folder with a report was found.');
    for (const sheet of written) console.log(`${sheet.html} (${sheet.rows} photos)`);
    return !written.length ? 1 : outcome?.refused.length ? 2 : 0;
  } catch (error) { console.error(message(error)); return 1; }
}

const entry = process.argv[1];
if (!process.env.VITEST && entry && (resolve(entry) === fileURLToPath(import.meta.url)
  || entry.endsWith('catalogueReleaseReviewCli.ts')
  || /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(entry))) {
  process.exitCode = await main(process.argv.slice(2));
}
