/** Fast (<90 s), $0 offline pre-merge runtime gate through real engine entrypoints. */
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  assertDevelopmentPath,
  DEFAULT_BUDGET_SECONDS,
  RUNTIME_GATE_CHECK_IDS,
  runRuntimeGate,
  type RuntimeGateCheckId,
} from './runtimeGateChecks';

async function main() {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      only: { type: 'string' },
      base: { type: 'string' },
      'check-commit': { type: 'string' },
      'budget-seconds': { type: 'string' },
      out: { type: 'string' },
    },
  });

  let only: RuntimeGateCheckId[] | undefined;
  if (values.only) {
    const requested = values.only.split(',').map(s => s.trim()).filter(Boolean);
    const valid = new Set<string>(RUNTIME_GATE_CHECK_IDS);
    for (const id of requested) {
      if (!valid.has(id)) {
        throw new Error(`Unknown runtime gate check "${id}". Valid checks: ${RUNTIME_GATE_CHECK_IDS.join(', ')}.`);
      }
    }
    only = requested as RuntimeGateCheckId[];
  }

  let budgetSeconds = DEFAULT_BUDGET_SECONDS;
  if (values['budget-seconds'] !== undefined) {
    const parsed = Number(values['budget-seconds']);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      throw new Error('Supply a positive number for --budget-seconds.');
    }
    budgetSeconds = parsed;
  }

  const outPath = values.out ? await assertDevelopmentPath(values.out, true) : undefined;
  const repo = resolve(import.meta.dirname, '../..');
  const summary = await runRuntimeGate({
    repo,
    only,
    baseRef: values.base,
    checkCommit: values['check-commit'],
    budgetSeconds,
  });

  const payload = JSON.stringify(summary, null, 2) + '\n';
  if (outPath) await writeFile(outPath, payload, { flag: 'wx' });
  for (const failure of summary.failures) {
    process.stderr.write(`FAIL [${failure.split(':')[0]}] ${failure.slice(failure.indexOf(':') + 1).trim()}\n`);
  }
  process.stdout.write(payload);
  if (!summary.passed) process.exitCode = 1;
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message.split('\n')[0]! : String(error);
  process.stderr.write(`FAIL [runtime-gate] ${message}\n`);
  process.exitCode = 1;
});
