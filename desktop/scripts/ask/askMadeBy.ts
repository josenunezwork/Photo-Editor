/** What a photo was made by, for whoever mends it later: the row in `run.json` says what was asked, and the program that Claude wrote for a wish stands nowhere else. It lies in `OUT/.ask/made-by/`, by what was asked and by the photo. */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { batchDigest } from '../../../scripts/catalogue/batchJournal';
import { HIDDEN, type AskRecord, type Asking } from './askRecord';
import { readJson, write } from './askSetFiles';

/** `note`: what its writer left for whoever mends one photo; of a recipe, the wish it was made for. */
export interface MadeBy { readonly program: string; readonly note: string }
/** The print of a photo, or '' for what holds for every photo of the run. */
const fileOf = (out: string, asked: Asking, print: string): string => join(out, HIDDEN, 'made-by', `${batchDigest([asked, print])}.json`);

export function noteMadeBy({ asked, out }: Pick<AskRecord, 'asked' | 'out'>, prints: readonly string[], made: MadeBy): void {
  mkdirSync(join(out, HIDDEN, 'made-by'), { recursive: true });
  for (const print of prints) write(fileOf(out, asked, print), JSON.stringify(made));
}
/** What is known of this photo, else of the whole run; a recipe and a line stand in what was asked. */
export function madeByOf(out: string, asked: Asking, print: string): MadeBy {
  const known = readJson<MadeBy>(fileOf(out, asked, print)) ?? readJson<MadeBy>(fileOf(out, asked, ''));
  return { program: known?.program ?? asked.program ?? (asked.word === 'line' ? asked.what : ''), note: known?.note ?? '' };
}
