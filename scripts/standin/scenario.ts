import { readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { readExactDataRecord } from '@/lib/automation/core/exactData';

export type StandinBehaviour =
  | Readonly<{ kind: 'fine' }>
  | Readonly<{ kind: 'needs-look' }>
  | Readonly<{ kind: 'refuse' }>
  | Readonly<{ kind: 'question' }>
  | Readonly<{ kind: 'fail' }>
  | Readonly<{ kind: 'slow'; ms: number }>;

export interface StandinScenario {
  readonly name: string;
  readonly about: string;
  readonly turnCostMicros: number;
  readonly imageCostMicros: number;
  readonly sends: readonly StandinBehaviour[];
  readonly otherwise: StandinBehaviour;
}

const SCENARIO_DIRECTORY = join(import.meta.dirname ?? __dirname, 'scenarios');
const SIMPLE_KINDS = ['fine', 'needs-look', 'refuse', 'question', 'fail'] as const;
const MAX_SLOW_MS = 10 * 60_000;
const MAX_COST_MICROS = 1_000_000;
const SCENARIO_NAME = /^[a-z0-9][a-z0-9-]{0,40}$/;

function parseBehaviour(value: unknown): StandinBehaviour | null {
  if (typeof value === 'string') return (SIMPLE_KINDS as readonly string[]).includes(value) ? { kind: value as typeof SIMPLE_KINDS[number] } : null;
  const slow = readExactDataRecord(value, { required: ['kind', 'ms'] });
  if (!slow || slow.kind !== 'slow' || typeof slow.ms !== 'number' || !Number.isSafeInteger(slow.ms) || slow.ms < 0 || slow.ms > MAX_SLOW_MS) return null;
  return { kind: 'slow', ms: slow.ms };
}

const isCost = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_COST_MICROS;

export function parseStandinScenario(value: unknown): StandinScenario {
  const record = readExactDataRecord(value, { required: ['name', 'about', 'turnCostMicros', 'imageCostMicros', 'sends', 'otherwise'] });
  if (!record) throw new Error('A scenario needs exactly: name, about, turnCostMicros, imageCostMicros, sends, otherwise.');
  if (typeof record.name !== 'string' || !SCENARIO_NAME.test(record.name)) throw new Error('Scenario name must be lowercase letters, digits and dashes.');
  if (typeof record.about !== 'string' || !record.about.trim()) throw new Error('Scenario about must say what the scenario scripts.');
  if (!isCost(record.turnCostMicros) || !isCost(record.imageCostMicros)) throw new Error('Scenario costs must be whole micro-dollars from 0 to 1,000,000.');
  if (!Array.isArray(record.sends) || record.sends.length > 500) throw new Error('Scenario sends must be a list of at most 500 behaviours.');
  const sends = record.sends.map((item, index) => {
    const behaviour = parseBehaviour(item);
    if (!behaviour) throw new Error(`Scenario send ${String(index + 1)} is not a behaviour.`);
    return behaviour;
  });
  const otherwise = parseBehaviour(record.otherwise);
  if (!otherwise) throw new Error('Scenario otherwise is not a behaviour.');
  return { name: record.name, about: record.about, turnCostMicros: record.turnCostMicros, imageCostMicros: record.imageCostMicros, sends, otherwise };
}

export function standinBehaviourFor(scenario: StandinScenario, sendIndex: number): StandinBehaviour {
  return scenario.sends[sendIndex - 1] ?? scenario.otherwise;
}

export function loadStandinScenario(nameOrPath: string): StandinScenario {
  if (/holdout|heldout/i.test(nameOrPath)) throw new Error('Scenario paths may not name a held-out folder.');
  const path = nameOrPath.endsWith('.json')
    ? (isAbsolute(nameOrPath) ? nameOrPath : resolve(nameOrPath))
    : SCENARIO_NAME.test(nameOrPath) ? join(SCENARIO_DIRECTORY, `${nameOrPath}.json`) : null;
  if (!path) throw new Error('A scenario is a bundled name (letters, digits, dashes) or a path ending in .json.');
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    throw new Error(`No scenario at ${path}.`, { cause: error });
  }
  return parseStandinScenario(JSON.parse(text) as unknown);
}
