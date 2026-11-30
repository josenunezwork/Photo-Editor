/** Compare the base removal engine on the same local planted catalogue rasters. */
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { developmentPath } from '../../engine-eval/removalPhysicsBank';
import { offlineWorker, rehearseCase, startOfflineRunner, type RehearsalCase } from '../../engine-eval/rehearseStructuredRemoval';

const execute = promisify(execFile);
const [folder, tag, mode, ...extra] = process.argv.slice(2);
if (!folder || !tag || (mode && mode !== '--classical-only') || extra.length) {
  throw new Error('Supply the planted development directory, local base image tag and optional --classical-only.');
}
const bank = await developmentPath(folder);
const cases = JSON.parse(await readFile(await developmentPath(join(bank, 'cases.json')), 'utf8')) as RehearsalCase[];
if (cases.length === 0 || cases.some(item => !/^v2-[a-z0-9-]+$/.test(item.id) || item.grounding !== 'mark-stroke')) {
  throw new Error('Expected classical grounding for explicitly registered catalogue plants.');
}
const context = 'colima-gimpshop-image-agent';
const { stdout } = await execute('docker', ['--context', context, 'image', 'inspect', tag, '--format', '{{.Id}}']);
const runner = startOfflineRunner(stdout.trim(), context, '1024m');
const results: Record<string, Awaited<ReturnType<typeof rehearseCase>>> = {};
try {
  const local = offlineWorker(runner.runner);
  let declinedNeuralSources = 0;
  const worker = mode === '--classical-only' ? {
    ...local,
    runLayerSource: async (...args: Parameters<NonNullable<typeof local.runLayerSource>>) => {
      const [request] = args;
      if (request.kind === 'remove-mark' || request.kind === 'donor') return local.runLayerSource!(...args);
      declinedNeuralSources += 1;
      return { kind: 'refused' as const, sourceKind: `worker:${request.kind}`, reason: 'Only classical sources run in this replay.' };
    },
  } : local;
  for (const item of cases) {
    results[item.id] = await rehearseCase(item, await developmentPath(join(bank, item.id)), worker, { kind: 'classical' });
    runner.assertHealthy();
    console.log(item.id, results[item.id]?.routed?.reason ?? 'refused');
  }
  if (mode === '--classical-only') console.log(`Declined ${declinedNeuralSources} nonclassical source requests before execution.`);
} finally {
  await runner.close();
}
await writeFile(await developmentPath(join(bank, 'main-attempts.json'), true), JSON.stringify(results, null, 2) + '\n', { flag: 'wx' });
