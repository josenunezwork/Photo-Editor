import { expect, it } from 'vitest';
import { parseArgs, prepareConcurrency, PREPARE_CONCURRENCY_ENV, type PrepareMachine } from './args';

const GiB = 1024 ** 3;
const args = ['--listings', 'l.json', '--assets', 'assets', '--spec', 's.json', '--out', 'out', '--local-only', '--on-error', 'report-and-continue'];

/** A machine whose readers count their calls, so a case shows whether the automatic branch ran at all. */
function machine(cpus: number, freeBytes: number, env: Record<string, string | undefined> = {}) {
  const hits = { cpus: 0, memory: 0 };
  const ports: PrepareMachine = { env, parallelism: () => { hits.cpus++; return cpus; }, availableBytes: () => { hits.memory++; return freeBytes; } };
  return { hits, ports };
}
const resolved = (argv: string[], ports: PrepareMachine) => prepareConcurrency(parseArgs([...args, ...argv]).concurrency, ports);

it('prepare picks its session count from the machine only when no count is given', () => {
  const cases: [label: string, argv: string[], cpus: number, free: number, env: Record<string, string>, expected: number, autoRuns: boolean][] = [
    ['no flag, 18 CPUs, 20 GiB', [], 18, 20 * GiB, {}, 4, true],
    ['no flag, 2 CPUs', [], 2, 20 * GiB, {}, 1, true],
    ['no flag, 3 GiB free', [], 18, 3 * GiB, {}, 1, true],
    ['no flag, 9 GiB free', [], 18, 9 * GiB, {}, 2, true],
    ['no flag, 1 CPU, nothing free', [], 1, 0, {}, 1, true],
    ['--concurrency 1 on a big machine', ['--concurrency', '1'], 18, 20 * GiB, {}, 1, false],
    ['--concurrency 8 on a small machine', ['--concurrency', '8'], 2, 3 * GiB, {}, 8, false],
    ['env pin 1', [], 18, 20 * GiB, { [PREPARE_CONCURRENCY_ENV]: '1' }, 1, false],
    ['flag wins over the env pin', ['--concurrency', '3'], 18, 20 * GiB, { [PREPARE_CONCURRENCY_ENV]: '1' }, 3, false],
    ['empty env pin means automatic', [], 18, 20 * GiB, { [PREPARE_CONCURRENCY_ENV]: '' }, 4, true],
  ];
  let autoHits = 0;
  for (const [label, argv, cpus, free, env, expected, autoRuns] of cases) {
    const { hits, ports } = machine(cpus, free, env);
    expect(resolved(argv, ports), label).toBe(expected);
    expect(hits, label).toEqual(autoRuns ? { cpus: 1, memory: 1 } : { cpus: 0, memory: 0 });
    autoHits += hits.cpus;
  }
  // The automatic branch ran for exactly the six cases without a flag or a pin.
  expect(autoHits).toBe(6);
});

it('prepare refuses a malformed env pin instead of guessing', () => {
  for (const value of ['0', '9', '1.5', 'four', '-1']) {
    const { hits, ports } = machine(18, 20 * GiB, { [PREPARE_CONCURRENCY_ENV]: value });
    expect(() => prepareConcurrency(undefined, ports), value).toThrow(PREPARE_CONCURRENCY_ENV);
    expect(hits).toEqual({ cpus: 0, memory: 0 });
  }
  // An explicit flag never reads the pin, so a stale bad pin cannot block it.
  expect(prepareConcurrency(2, machine(18, 20 * GiB, { [PREPARE_CONCURRENCY_ENV]: 'bad' }).ports)).toBe(2);
});
