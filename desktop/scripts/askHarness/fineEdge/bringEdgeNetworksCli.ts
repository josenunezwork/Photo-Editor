/** `npm run desk:edges [-- --yes] [-- --from FOLDER]`: brings the networks of the fine edge to this Mac. It says what it would fetch, and from where, and fetches only after a yes. */
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';

import { bringEdgeNetworks } from './bringEdgeNetworks';

const { values: { from, yes } } = parseArgs({ args: process.argv.slice(process.argv.indexOf('--') + 1 || 2), options: { from: { type: 'string' }, yes: { type: 'boolean' } } });

async function isAgreed(question: string): Promise<boolean> {
  if (yes) return true;
  if (!process.stdin.isTTY || !process.stdout.isTTY) { console.log(`${question} Nobody sits at a terminal to say yes to that. With --yes it goes on by itself.`); return false; }
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  try { return /^\s*y(?:es)?\s*$/iu.test(await lines.question(`${question} (y/n) `)); } finally { lines.close(); }
}

try {
  if (!await bringEdgeNetworks({ from: from ?? null, isAgreed, say: (line) => { console.log(line); } })) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
