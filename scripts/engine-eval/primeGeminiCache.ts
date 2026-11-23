import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { assertDevPath, loadDevOutputs, loadJudgeInput } from './calibrationData';
import { createGeminiJudge } from './candidateJudge';
import { createGeminiWarmup } from './deferredJudging';
import { measuredRubricVerdicts } from './measuredRubric';

async function main() {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter(arg => arg !== '--'),
    options: {
      archive: { type: 'string', multiple: true },
      'judge-cache': { type: 'string' },
      'send-dev-evidence': { type: 'boolean' },
    },
  });
  if (!values.archive?.length || !values['judge-cache'] || !values['send-dev-evidence']) {
    throw new Error('Usage: vite-node scripts/engine-eval/primeGeminiCache.ts -- --archive <DEV report> [--archive …] --judge-cache <directory> --send-dev-evidence');
  }
  const cache = resolve(values['judge-cache']);
  assertDevPath(cache);
  const { outputs } = await loadDevOutputs(values.archive, 'scripts/engine-eval/tasks.json');
  const stop = new AbortController();
  const abort = () => stop.abort(new Error('Gemini judging interrupted.'));
  process.once('SIGINT', abort);
  process.once('SIGTERM', abort);
  const gemini = createGeminiJudge(cache, stop.signal);
  const warmup = createGeminiWarmup();
  try {
    for (const output of outputs) {
      if (output.scoreEvidence?.modelRefusal) continue;
      warmup.enqueue(output.id, async () => {
        stop.signal.throwIfAborted();
        const input = { ...await loadJudgeInput(output), signal: stop.signal };
        const measured = measuredRubricVerdicts(
          input.task, output.scoreEvidence?.measures, output.scoreEvidence?.outsideChange, input,
        );
        return gemini.prime(input, measured, 'dev', () => stop.abort(new Error('Gemini subscription limit reached.')));
      });
    }
    const verdicts = await warmup.drain();
    const failures = verdicts.filter(result => result.status === 'rejected');
    const saved = verdicts.filter(result => result.status === 'fulfilled' && result.value && !result.value.verdict.cacheHit).length;
    console.log(`Gemini development cache: ${saved} new verdict(s), ${failures.length} incomplete trial(s).`);
    if (failures.length) throw failures[0]!.reason;
  } finally {
    process.off('SIGINT', abort);
    process.off('SIGTERM', abort);
  }
}

void main().catch(error => {
  console.error(error instanceof Error ? error.message : 'Gemini judging failed.');
  process.exitCode = 1;
});
