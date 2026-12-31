/** What was typed after `npm run ask`. */
import { parseArgs } from 'node:util';

import { ASK_WAYS, isAskWay, type AskWay } from '@/lib/automation/askWay/askWay';

import { holdsKey, KEY_PLACE } from './askKey';

/** A failure in one plain sentence that says what to do. */
export class Sentence extends Error {}

export type Asked =
  | { readonly is: 'run'; readonly given: string; readonly out: string; readonly wish: string; readonly way: AskWay | null }
  | { readonly is: 'way'; readonly save: AskWay | null };

const RUN = 'npm run ask -- --in <photo or folder> --out <folder> --say "make the background white"', WAYS = ASK_WAYS.join(' or ');
/** The words typed are never repeated: one of them may be a key. */
export function askedIn(typed: readonly string[]): Asked {
  const args = typed.filter((arg) => arg !== '--');
  if (args.some(holdsKey)) throw new Sentence(`A key does not belong in a command: npm and your shell have now written it down. Make a new one in the Claude Console, put that in ${KEY_PLACE}, then run this again without it.`);
  if (args[0] === 'way') {
    const [, save, ...more] = args;
    if (more.length || (save !== undefined && !isAskWay(save))) throw new Sentence(`Choose ${WAYS}: npm run ask:way -- plan`);
    return { is: 'way', save: save ?? null };
  }
  let values: { readonly in?: string; readonly out?: string; readonly say?: string; readonly with?: string };
  try { ({ values } = parseArgs({ args, options: { in: { type: 'string' }, out: { type: 'string' }, say: { type: 'string' }, with: { type: 'string' } } })); } catch {
    throw new Sentence(`Something in this command is not known here. It takes --in, --out, --say and --with, and never a key: ${RUN}`);
  }
  const wish = values.say?.trim();
  if (!values.in || !values.out || !wish) throw new Sentence(`Say which photo, where the result goes and what to change: ${RUN}`);
  if (values.with !== undefined && !isAskWay(values.with)) throw new Sentence(`After --with comes ${WAYS}.`);
  return { is: 'run', given: values.in, out: values.out, wish, way: values.with ?? null };
}
