import { resolve } from 'node:path';
import { refuseHeldOutPath } from './batchJournal';
import { writeReleaseReview } from './catalogueReleaseReview';
import { message } from './storage';

export const RELEASE_REVIEW_USAGE = `npx vite-node --script scripts/catalogue/catalogueReleaseReviewCli.ts -- --release DIR

Writes review.html and review.json in a finished catalogue release folder (or in every folder of a --recursive
release): what each photo released, by which route, and why held photos were held. Local only: reads the release
folder and its originals, writes nothing outside the release folder, sends nothing anywhere.`;

export function parseReleaseReviewArgs(args: readonly string[]): { release: string } | 'help' {
  let release: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const key = args[i]!;
    if (key === '--') continue;
    if (key === '--help' || key === '-h') return 'help';
    const value = args[++i];
    if (key !== '--release' || release !== undefined || !value || value.startsWith('--')) throw new Error('Unknown, repeated or missing argument: ' + key);
    release = refuseHeldOutPath(resolve(value));
  }
  if (!release) throw new Error('--release is required.');
  return { release };
}

export async function main(args: readonly string[]): Promise<number> {
  let parsed: ReturnType<typeof parseReleaseReviewArgs>;
  try { parsed = parseReleaseReviewArgs(args); }
  catch (error) { console.error(message(error) + '\n\n' + RELEASE_REVIEW_USAGE); return 64; }
  if (parsed === 'help') { console.log(RELEASE_REVIEW_USAGE); return 0; }
  try {
    const written = await writeReleaseReview(parsed.release);
    if (!written.length) console.error('No release folder with a report was found.');
    for (const sheet of written) console.log(`${sheet.html} (${sheet.rows} photos)`);
    return written.length ? 0 : 1;
  } catch (error) { console.error(message(error)); return 1; }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('catalogueReleaseReviewCli.ts')) {
  void main(process.argv.slice(2)).then(code => { process.exitCode = code; });
}
