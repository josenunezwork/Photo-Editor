import { join, resolve } from 'node:path';
import { STANDIN_DEFAULT_ORIGIN, STANDIN_DEFAULT_PORT, STANDIN_LABEL, startStandinEngine, type StandinEngine } from './backend';
import { identifyStandinPicture } from './identify';
import { loadStandinScenario } from './scenario';

const OPTIONS = ['--scenario', '--origin', '--port', '--journal'] as const;

function parseArguments(args: readonly string[]): Readonly<{ scenario: string; origin: string; port: number; journal: string }> {
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index]!;
    if (flag === '--') continue;
    if (!(OPTIONS as readonly string[]).includes(flag)) throw new Error(`Unknown option ${flag}. Options: ${OPTIONS.join(', ')}.`);
    const value = args[index + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value.`);
    values.set(flag, value);
    index += 1;
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const journal = resolve(values.get('--journal') ?? join('.tmp', 'standin', stamp, 'journal.jsonl'));
  if (/holdout|heldout/i.test(journal)) throw new Error('The journal path may not name a held-out folder.');
  return {
    scenario: values.get('--scenario') ?? 'default',
    origin: values.get('--origin') ?? STANDIN_DEFAULT_ORIGIN,
    port: Number(values.get('--port') ?? STANDIN_DEFAULT_PORT),
    journal,
  };
}

let engine: StandinEngine;
try {
  const parsed = parseArguments(process.argv.slice(2));
  const scenario = loadStandinScenario(parsed.scenario);
  engine = await startStandinEngine({ scenario, origin: parsed.origin, port: parsed.port, journalPath: parsed.journal, identify: identifyStandinPicture });
  process.stdout.write(`${STANDIN_LABEL}. No credentials are read and no provider requests are made.\n`);
  process.stdout.write(`Scenario ${scenario.name}: ${scenario.about}\n`);
  process.stdout.write(`Listening on 127.0.0.1:${String(parsed.port)} for ${parsed.origin}. Journal: ${parsed.journal}\n`);
  process.stdout.write(`Open the editor connected to it: ${engine.link}\n`);
} catch (error) {
  process.stderr.write(`Stand-in engine did not start: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  void engine.close().then(() => process.exit(0), () => process.exit(1));
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
