/**
 * What a program of front 4 is told of its photos together: the table of the set (factsTable.ts) as a file that only the box reads. A photo that a
 * set does alone asks in a box that holds no other, so what it says of all of them is settled over the whole set first, and once for each program.
 */
import type { KeptFiles } from '@/lib/automation/askRoad/foundFirst';
import { hashOf } from '@/lib/automation/askRoad/passes';
import { withoutKeptNames } from '@/lib/automation/programBox/keptShelf';
import { planAmong, programFor, TABLE_FILE, tableBytes, type SetPlan } from '@/lib/automation/programBox/kit/setPlan';
import { ProgramBoxError, type Front, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

import { tableOf, type FactsTable } from './factsTable';

/** Whether a program says something of its photos together. Only then are they measured. */
export const saysPhotos = (program: string): boolean => /\bphotos\b/u.test(program);
/** What can only be settled with all photos of the set in one box. */
const NEEDS_ALL = /\.\s*(?:same|each|odd|groups|alike)\s*\(/u, USUAL = /\bphotos\s*\.\s*usual\b/gu;

/** The table of these photos; one that cannot be read has no row. */
export async function tableFile({ whole }: Pick<FactsTable, 'whole'>, names: readonly string[], front: Front): Promise<{ readonly files: KeptFiles; readonly print: string }> {
  const rows = (await Promise.all(names.map(whole))).flatMap((one) => one?.row ?? []), bytes = tableBytes(tableOf(rows, front));
  return { files: { names: [TABLE_FILE], read: (name) => (name === TABLE_FILE ? { bytes } : null) }, print: await hashOf('table', bytes) };
}
/** `own` with these files beside it, and all else that it is. */
export const withFiles = <Own extends KeptFiles>(own: Own, more: KeptFiles): Own => ({ ...own, names: [...own.names, ...more.names], read: (name: string) => own.read(name) ?? more.read(name) });
/** A run over these photos that is handed their table wherever its program speaks of them together. */
export function withTable<Tools, Kept extends KeptFiles>(run: (program: string, tools: Tools, kept?: Kept, front?: Front) => Promise<ProgramBoxOutcome>, table: Pick<FactsTable, 'whole'>, names: readonly string[]): typeof run {
  let made: ReturnType<typeof tableFile> | null = null;
  return async (program, tools, kept, front) => (front === 4 && kept && names.length > 1 && saysPhotos(program) ? run(program, tools, withFiles(kept, (await (made ??= tableFile(table, names, front))).files), front) : run(program, tools, kept, front));
}

export interface WholeSet {
  /** The table of all photos of the set. */
  readonly table: () => ReturnType<typeof tableFile>;
  /** The program that this photo is done with in a box of its own. `run` is handed the whole set, and the table. */
  readonly aloneFor: (program: string, name: string, run: (program: string, names: readonly string[], table: KeptFiles) => Promise<ProgramBoxOutcome>) => Promise<string>;
}
export function wholeSet(facts: Pick<FactsTable, 'whole'>, names: readonly string[], front: Front): WholeSet {
  let made: ReturnType<typeof tableFile> | null = null, usual: Promise<string> | null = null;
  const plans = new Map<string, Promise<SetPlan | null>>(), table = (): ReturnType<typeof tableFile> => (made ??= tableFile(facts, names, front));
  return {
    table,
    aloneFor: async (program, name, run) => {
      const all = async (text: string): Promise<ProgramBoxOutcome> => run(text, names, (await table()).files);
      /** Null where the program makes nothing of the whole set by itself; then its own box says what is wrong with it. */
      const planned = async (): Promise<SetPlan | null> => {
        try { const { others, plan } = planAmong(withoutKeptNames((await all(program)).results).flatMap((one) => (one.kind === 'move' || one.kind === 'layer' ? [] : [one])), names); return others.length ? null : plan; } catch (error) {
          if (error instanceof ProgramBoxError && error.code === 'program') return null;
          // This Mac's fault, and not kept as an answer.
          plans.delete(program);
          throw error;
        }
      };
      if (NEEDS_ALL.test(program)) {
        const one = plans.get(program) ?? planned();
        plans.set(program, one);
        const plan = await one, own = plan && programFor(plan, name);
        if (own === '') throw new ProgramBoxError('program', `This program does other photos of the set and says nothing of “${name}”. Every photo of the set is done by it, so say what is done with this one.`);
        if (own) return own;
      }
      if (!program.match(USUAL)) return program;
      const said = usual ??= all('console.log(JSON.stringify(await photos.usual));').then(({ printed }) => JSON.stringify(JSON.parse(printed)));
      said.catch(() => { usual = null; });
      return program.replace(USUAL, `Promise.resolve(${await said})`);
    },
  };
}
