/**
 * npm run spend:total -- [--days N] [--state <engine state folder>]... [output folder or spend file]...
 * Prints what the paid tools on this machine reserved and spent, per day, tool and run. Read only.
 */
import { readdir } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isEntryModule } from '../lib/isEntryModule';
import { authorRunId, countedMicros, machineSpendDirectory, readSpendRecords, rollingDayMicros, spendRunKey, type SpendCall, type SpendRecords } from './read';

const usd = (micros: number) => '$' + (micros / 1_000_000).toFixed(4);
const day = (at: number) => { const d = new Date(at); return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export function renderSpendTotal(records: SpendRecords, options: Readonly<{ days?: number; names?: ReadonlyMap<string, string>; now?: number }> = {}): string {
  const now = options.now ?? Date.now();
  const groups = new Map<string, Map<string, SpendCall[]>>();
  for (const call of records.calls) {
    const tools = groups.get(day(call.at)) ?? new Map<string, SpendCall[]>();
    const key = [call.tool, options.names?.get(call.run) ?? (call.capped ? '' : 'run ' + call.run), call.capped ? 'capped' : 'counted, not capped'].join('\t');
    tools.set(key, [...tools.get(key) ?? [], call]);
    groups.set(day(call.at), tools);
  }
  const sum = (calls: readonly SpendCall[], value: (call: SpendCall) => number) => calls.reduce((total, call) => total + value(call), 0);
  const amounts = (calls: readonly SpendCall[]) => `reserved ${usd(sum(calls, call => call.reservedMicros))}, actual ${usd(sum(calls, call => call.chargedMicros ?? 0))}, `
    + `unconfirmed ${usd(sum(calls, call => call.chargedMicros === null ? call.reservedMicros : 0))}, ${String(calls.length)} call(s)`;
  const lines: string[] = [];
  for (const [date, tools] of [...groups].sort(([a], [b]) => a < b ? -1 : 1).slice(-(options.days ?? 14))) {
    const all = [...tools.values()].flat();
    const total = sum(all, countedMicros), capped = sum(all.filter(call => call.capped), countedMicros);
    lines.push(`${date}  total ${usd(total)}  (under the daily cap ${usd(capped)}; counted, not capped ${usd(total - capped)})`);
    for (const [key, calls] of [...tools].sort(([a], [b]) => a < b ? -1 : 1)) {
      const [tool, run, cap] = key.split('\t');
      lines.push(`  ${tool!}${run ? ` [${run}]` : ''}, ${cap!}: ${amounts(calls)}`);
    }
  }
  if (!lines.length) lines.push('No spending is recorded.');
  const rolling = rollingDayMicros(records.calls, now);
  lines.push('', `Last 24 hours and every open hold, all tools: ${usd(rolling)}. The engine's daily cap is ${usd(records.dailyCapMicros)}; it covers only the lines marked capped.`);
  if (rolling > records.dailyCapMicros) lines.push('One combined limit at that amount would have been passed. Nothing enforces one today.');
  if (records.recordingFailures) lines.push(`Recording failed for ${String(records.recordingFailures)} line(s); they are included from the fallback record.`);
  for (const problem of records.problems) lines.push('Warning: the total may be short. ' + problem);
  return lines.join('\n') + '\n';
}

export async function runSpendTotal(args: readonly string[]): Promise<string> {
  const { values, positionals } = parseArgs({ args: args.filter(arg => arg !== '--'), allowPositionals: true,
    options: { days: { type: 'string' }, state: { type: 'string', multiple: true } } });
  const days = values.days === undefined ? undefined : Number(values.days);
  if (days !== undefined && (!Number.isSafeInteger(days) || days < 1)) throw new Error('--days needs a whole number above zero.');
  // An engine on another port keeps its state under the checkout it was started from, with a daily cap of its own.
  const local = join(process.cwd(), '.artifacts', 'image-engine');
  const others = values.state ?? (await readdir(local).catch(() => [] as string[])).filter(name => /^\d+$/u.test(name)).map(name => join(local, name));
  const main = await readSpendRecords(machineSpendDirectory(), { toolFiles: positionals.map(path => resolve(path)) });
  const rest = await Promise.all(others.map(path => readSpendRecords(resolve(path))));
  const names = new Map(positionals.flatMap(path => [path, join(path, 'outline')].map(folder => [spendRunKey(resolve(folder)), basename(resolve(path))] as const)));
  // The Method author command names its run by a hash of its folder, which the record hashes again as a run id.
  for (const path of positionals) names.set(spendRunKey(authorRunId(resolve(path))), basename(resolve(path)));
  const all = [main, ...rest];
  return renderSpendTotal({ calls: all.flatMap(item => item.calls), dailyCapMicros: main.dailyCapMicros,
    unreadable: all.some(item => item.unreadable),
    recordingFailures: all.reduce((sum, item) => sum + item.recordingFailures, 0), problems: all.flatMap(item => item.problems) }, { days, names });
}

if (isEntryModule(import.meta.url)) {
  try { process.stdout.write(await runSpendTotal(process.argv.slice(2))); }
  catch (error) { process.stderr.write((error instanceof Error ? error.message : 'The spend total failed.') + '\n'); process.exitCode = 1; }
}
