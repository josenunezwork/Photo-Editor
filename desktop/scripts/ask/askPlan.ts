/**
 * A line over more photos than one box holds at once, said of the set: `photos.same()`, `photos.each(…)`. The box only notes what is to be done, and
 * this command does it photo by photo (askSet/runPlan.ts): a few samples first, one question at a terminal, then the rest. No model is asked.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { NoAnswer } from '@/lib/automation/askChain/types';
import { samplesOf, tableOf } from '@/lib/automation/askSet/factsTable';
import { runPlan } from '@/lib/automation/askSet/runPlan';
import { cutByMeasure } from '@/lib/automation/lineRecipe/cutByMeasure';
import { planAmong, TABLE_FILE, tableBytes } from '@/lib/automation/programBox/kit/setPlan';
import { ProgramBoxError } from '@/lib/automation/programBox/programBox';
import { countNoun } from '@/lib/shell/copyFormat';

import type { Given } from './askFiles';
import type { AskBox, MacTools, Terminal, Told } from './askHands';
import { HIDDEN, type AskRecord } from './askRecord';
import { keepRows } from './askRows';
import { pictureOf } from './askRunRecipe';
import { macPorts, photosOfSet, write } from './askSetFiles';
import { Sentence } from './askWords';

export interface PlanJob { readonly line: string; readonly given: Given; readonly todo: readonly string[]; readonly prints: ReadonlyMap<string, string>; readonly record: AskRecord; readonly box: AskBox; readonly tools: MacTools; readonly signal: AbortSignal; readonly told: Told; readonly terminal: Terminal | null; /** What to do where the line says nothing of the set. */ readonly noPlan: string }
/** Whether a line says something of all its photos together. */
export const isOfSet = (line: string): boolean => /\bphotos\s*\./u.test(line);

export async function runLinePlan({ box, given, line, noPlan, prints, record, signal, terminal, todo, told, tools }: PlanJob): Promise<void> {
  const hidden = join(record.out, HIDDEN, 'set'), agreed = join(hidden, 'agreed'), desk = mkdtempSync(join(tmpdir(), 'ask-plan-'));
  try {
    const { gone, hands, keptAs, table } = photosOfSet({ folder: given.folder, hidden, prints, box, tools, signal, wish: '', cutOut: cutByMeasure, ports: { ...macPorts(tools), asks: 1, ask: () => Promise.reject(new NoAnswer('No model is asked by this command.')) } });
    const rows = (await Promise.all(given.names.map(async (name) => (await table.whole(name))?.row ?? []))).flat(), bytes = tableBytes(tableOf(rows));
    // The program opens no photo of so many: it says what is to be done with each of them.
    const { answer, results } = await box.run(line, { given, photos: new Map(), signal }, undefined, { names: [TABLE_FILE], read: (name) => (name === TABLE_FILE ? { bytes } : null) }).catch((error: unknown) => { if (signal.aborted || !(error instanceof ProgramBoxError)) throw error; throw new Sentence(`The line stopped before anything was made. ${error.detail || error.code}`); }), { plan } = planAmong(results.flatMap((one) => (one.kind === 'move' || one.kind === 'layer' ? [] : [one])));
    if (!plan) throw new Sentence(answer?.did === 'refuse' && answer.say ? answer.say : noPlan);
    mkdirSync(agreed, { recursive: true });
    const end = await runPlan(plan, {
      ...hands, samples: samplesOf(rows),
      agreed: { get: (key) => Promise.resolve(existsSync(join(agreed, key))), put: (key) => { write(join(agreed, key), ''); return Promise.resolve(); } },
      // Nothing is sent and nothing is spent, so where nobody sits at a terminal it goes on.
      yes: async (samples) => {
        if (!terminal) return true;
        for (const { kept, name, why } of samples) told.say(kept ? `Sample: ${join(hidden, 'made', kept)}${why ? `. To look at: ${why}` : ''}` : `Sample: nothing was made of ${name}. ${why}`);
        return /^\s*y(?:es)?\s*$/iu.test(await terminal.ask(`${countNoun(samples.length, 'sample')} of ${given.names.length.toString()} photos ${samples.length === 1 ? 'is' : 'are'} made. Make the others like this? (y/n) `));
      },
    });
    const made = new Map(end.rows.map((row) => [row.name, row]));
    for (const name of todo) {
      const row = made.get(name), kept = row?.kept;
      await keepRows(record, { ...given, names: [name] }, [name], prints, { by: 'line', results: kept ? [pictureOf(name, keptAs(kept))] : [], doubt: () => row?.why ?? '', none: () => gone.get(name) ?? (row?.why || 'The line says nothing of it.'), lasts: () => end.isWhole && !gone.has(name) }, desk);
    }
  } finally { rmSync(desk, { recursive: true, force: true }); }
}
