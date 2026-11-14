import { readFile } from 'node:fs/promises';
import { parseTonePolicy } from '@/lib/automation/agent/creativePartner/tonePolicy';
import { startRenderer } from './browser';
import { runCatalogueTone } from './run';

async function main() {
  const args = process.argv.slice(2); const values = new Map<string, string>(); const flags = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--cohere' || arg === '--assume-srgb') { if (flags.has(arg)) throw new Error(`Duplicate ${arg}`); flags.add(arg); }
    else if (['--input', '--out', '--policy'].includes(arg) && args[i + 1] && !args[i + 1]!.startsWith('--') && !values.has(arg)) values.set(arg, args[++i]!);
    else throw new Error(`Invalid argument ${arg}`);
  }
  const input = values.get('--input'), out = values.get('--out'), policyPath = values.get('--policy');
  if (!input || !out || !policyPath) throw new Error('Usage: catalogue:tone --input DIR --policy FILE --out NEW_DIR --assume-srgb [--cohere]');
  const policy = parseTonePolicy(JSON.parse(await readFile(policyPath, 'utf8'))); if (!policy) throw new Error('Invalid explicit tone policy');
  const renderer = await startRenderer();
  try { const summary = await runCatalogueTone({ input, out, policy, cohere: flags.has('--cohere'), assumeSrgb: flags.has('--assume-srgb') }, renderer); process.stdout.write(JSON.stringify({ count: summary.count, succeeded: summary.succeeded, held: summary.held, failed: summary.failed }) + '\n'); if (summary.failed) process.exitCode = 1; }
  finally { await renderer.close(); }
}
main().catch(error => { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); process.exitCode = 1; });
