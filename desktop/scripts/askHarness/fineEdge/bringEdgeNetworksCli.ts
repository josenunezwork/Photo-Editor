/** `npm run desk:edges [-- --yes] [-- --from FOLDER]`: brings the networks of the fine edge to this Mac. It says what it would fetch, and from where, and fetches only after a yes. */
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';

import { bringEdgeNetworks } from './bringEdgeNetworks';

async function isAgreed(question: string): Promise<boolean> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) { console.log(`${question} Nobody sits at a terminal to say yes to that. With --yes it goes on by itself.`); return false; }
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  // Ctrl-D is no yes either.
  try { return /^\s*y(?:es)?\s*$/iu.test(await lines.question(`${question} (y/n) `).catch(() => '')); } finally { lines.close(); }
}

try {
  const { values: { from, yes } } = parseArgs({ args: process.argv.slice(process.argv.indexOf('--') + 1 || 2), options: { from: { type: 'string' }, yes: { type: 'boolean' } } });
  const say = (line: string): void => { console.log(line); }, isAgreedBefore = (question: string): Promise<boolean> => { say(`${question} Yes, by --yes.`); return Promise.resolve(true); };
  if (!await bringEdgeNetworks({ from: from ?? null, isAgreed: yes ? isAgreedBefore : isAgreed, say })) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
