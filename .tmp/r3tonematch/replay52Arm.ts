import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { compareMainIdentity, type IdentityArm } from '../../scripts/engine-eval/checkMainIdentity';
import { developmentPath } from '../../scripts/engine-eval/removalPhysicsBank';
import { offlineWorker, rehearseCase, rehearsalMaskMode, startOfflineRunner, type RehearsalCase, type RemovalIdentity } from '../../scripts/engine-eval/rehearseStructuredRemoval';

async function readArm(path: string): Promise<IdentityArm> {
  return JSON.parse(await readFile(await developmentPath(path), 'utf8')) as IdentityArm;
}

const [mode, ...args] = process.argv.slice(2);
if (mode === 'compare') {
  const [beforePath, afterPath, receiptPath, base, candidate, image] = args as [string, string, string, string, string, string];
  const before = await readArm(beforePath), after = await readArm(afterPath);
  const result = compareMainIdentity(before, after, new Set());
  const delivered = Object.values(before.removals).filter(item => item.outcome === 'delivered').length;
  const cases = Object.keys(before.removals).length;
  if (cases !== 52 || Object.keys(after.removals).length !== cases) throw new Error('Expected both complete 52-case arms.');
  await writeFile(await developmentPath(receiptPath, true), JSON.stringify({
    base, candidate, image, banks: ['v1'], cases, delivered, allowChanged: [], ...result, before, after,
  }, null, 2) + '\n', { flag: 'wx' });
  console.log(`${cases} saved removal cases, ${delivered} delivered on main, ${result.unexpected.length} unexpected differences.`);
  if (result.unexpected.length) process.exitCode = 1;
} else if (mode === 'replay') {
  const [preparedPath, fixturesPath, image, outputPath, arm] = args as [string, string, string, string, string];
  const prepared = await developmentPath(preparedPath), fixtures = await developmentPath(fixturesPath);
  const output = await developmentPath(outputPath, true);
  const cases = JSON.parse(await readFile(await developmentPath(join(prepared, 'cases.json')), 'utf8')) as RehearsalCase[];
  if (cases.length !== 52 || new Set(cases.map(item => item.id)).size !== 52 || cases.some(item => !/^[a-z0-9-]+$/.test(item.id))) {
    throw new Error('Expected the 52 distinct real-SAM development cases.');
  }
  for (const item of cases) {
    await developmentPath(join(prepared, item.id, 'marked.png'));
    await developmentPath(join(fixtures, `${item.id}.json.gz`));
  }
  const sandbox = startOfflineRunner(image, 'colima-gimpshop-image-agent');
  const removals: Record<string, RemovalIdentity> = {};
  try {
    const worker = offlineWorker(sandbox.runner);
    for (const item of cases) {
      const capture: { result?: RemovalIdentity } = {};
      await rehearseCase(item, join(prepared, item.id), worker, rehearsalMaskMode(item, fixtures), capture);
      sandbox.assertHealthy();
      if (!capture.result) throw new Error(`Missing capture for ${item.id}.`);
      removals[item.id] = capture.result;
      console.log(arm, item.id, capture.result.removalMethod ?? capture.result.outcome);
    }
  } finally {
    await sandbox.close();
  }
  await writeFile(output, JSON.stringify({ removals, catalogue: {} } satisfies IdentityArm, null, 2) + '\n', { flag: 'wx' });
} else {
  throw new Error('Choose replay or compare.');
}
