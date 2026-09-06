/** Offline only. This command cannot dispatch a provider or resolve credentials. */
import { readFileSync } from 'node:fs';
import { evaluateCreativePlannerBenchmark } from '@/lib/automation/agent/creativePlanner/creativePlannerBenchmark';

const args = process.argv.slice(2).filter((item) => item !== '--');
if (args.length !== 2 || args[0] !== '--replay' || !args[1]) {
  process.stderr.write('Usage: vite-node scripts/cc5-creative-planner-eval.ts -- --replay <local-evidence.json>\n');
  process.exitCode = 2;
} else {
  try {
    const report = evaluateCreativePlannerBenchmark(JSON.parse(readFileSync(args[1], 'utf8')) as unknown);
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    process.exitCode = report.status === 'invalid-evidence' || report.status === 'needs-work' ? 1 : 0;
  } catch {
    process.stderr.write('Cannot read valid local benchmark evidence. No provider was contacted.\n');
    process.exitCode = 2;
  }
}
