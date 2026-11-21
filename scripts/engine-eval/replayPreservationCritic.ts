import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImagePreview } from '@/lib/automation/generalImage/types';
import { isRecord } from '@/lib/guards';
import { CODEX_CLI_DEFAULT_EXECUTABLE, runCodexCliProcess, verifyCodexExecutable, type VerifiedClaudeExecutable } from '../generalImageWorker/codexCliProcess';
import { criticPreservationChecks, readCriticPreservationChecks } from '../generalImageWorker/criticPreservation';
import { installedPlannerProfile } from '../generalImageWorker/engineSettings';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from '../generalImageWorker/modelContract';
import { encodePngBytes, readImageRgba, resizeRgbaBilinear, type RgbaImage } from './imageIo';
import { CODEX_JUDGE_MODEL } from './judge';
import { selectPreservationCrops } from './preservationCrops';
import { loadEvalTasks } from './tasks';
import type { EvalTaskDefinition, EvalTaskRunRecord } from './types';

function preview(image: RgbaImage, role: 'source' | 'candidate', assetId: string, crop?: GeneralImagePreview['crop']): GeneralImagePreview {
  return { role, assetId, width: image.width, height: image.height, ...(crop ? { crop } : {}),
    dataUrl: `data:image/png;base64,${Buffer.from(encodePngBytes(image)).toString('base64')}` };
}

function overview(image: RgbaImage): RgbaImage {
  const scale = Math.min(1, 1024 / Math.max(image.width, image.height));
  return scale === 1 ? image : resizeRgbaBilinear(image, Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
}

async function replay(run: EvalTaskRunRecord, task: EvalTaskDefinition, path: string, executable: VerifiedClaudeExecutable, signal: AbortSignal) {
  const [sourceBytes, resultBytes] = await Promise.all([readFile(join(path, 'source.png')), readFile(join(path, 'result.png'))]);
  const [source, result] = await Promise.all([readImageRgba(join(path, 'source.png')), readImageRgba(join(path, 'result.png'))]);
  const candidateId = run.selectedCandidateId ?? 'candidate-1';
  const crops = selectPreservationCrops(task, source, result);
  const dimensions = (image: RgbaImage) => ({ sourceWidth: image.width, sourceHeight: image.height });
  const request: GeneralImageModelRequest = {
    version: GENERAL_IMAGE_PROTOCOL, taskId: run.runKey, intentEpoch: 0, role: 'critic', routingPolicyId: 'a'.repeat(64), routing: { route: 'critic', reason: 'critic' },
    maxModelCostMicros: 0, planAllowed: false, goal: task.prompt,
    assets: [{ id: 'source', role: 'source', name: 'Source', width: source.width, height: source.height }],
    journal: [], previousProgram: null, observations: [], userDirections: [], step: 1,
    previews: [preview(overview(source), 'source', 'source'), preview(overview(result), 'candidate', candidateId),
      ...crops.flatMap(({ location, source: before, result: after }) => [
        preview(before, 'source', 'source', { ...location.source, ...dimensions(source) }),
        preview(after, 'candidate', candidateId, { ...location.result, ...dimensions(result) }),
      ])],
    requirements: [{ id: 'req-1', text: task.prompt }],
    feedback: [`Whole source: ${source.width} × ${source.height}. Whole result: ${result.width} × ${result.height}.`,
      ...crops.map(({ location }) => `${location.label}: source ${JSON.stringify(location.source)}; result ${JSON.stringify(location.result)}.`)].join('\n'),
    shareEvidence: true, preservationReview: true, imageServicesAllowed: false, maxImageCostMicros: 0, remainingExperiments: 0, remainingInspections: 0,
  };
  const rubric = criticPreservationChecks(request);
  if (rubric.length === 0) throw new Error('No preservation checklist applies.');
  const prepared = prepareGeneralImageModelContract(request);
  const images = prepared.previews.map(({ metadata, dataUrl }, index) => ({
    name: `image-${String(index + 1).padStart(2, '0')}.png`, metadata, bytes: Buffer.from(dataUrl.split(',', 2)[1]!, 'base64'),
  }));
  const selected = run.candidates.find(candidate => candidate.id === run.selectedCandidateId);
  const matchedTurns = run.plannerTurns.filter(turn => turn.role === 'critic' && turn.verdict && selected && turn.summary === selected.reviewSummary);
  const historicalTurn = matchedTurns.length === 1 ? matchedTurns[0] : undefined;
  const effort = historicalTurn?.route === 'expert-critic' ? 'medium' : 'low';
  const resultTurn = await runCodexCliProcess({
    executable, model: CODEX_JUDGE_MODEL, effort, serviceTier: 'fast', subscriptionOnly: true, deadline: performance.now() + 120_000,
    baseInstructions: prepared.instructions,
    prompt: [prepared.metadata, ...images.map(({ name, metadata }) => `${name} ${metadata}`), prepared.turnMetadata, prepared.turnGuidance].join('\n\n'),
    schemaText: JSON.stringify(prepared.schema), images,
  }, signal);
  if (resultTurn.usageLimited) throw new Error('Codex subscription usage limit reached.');
  if (resultTurn.receipt.exitCode !== 0 || resultTurn.receipt.failure) throw new Error(`Critic replay failed (${resultTurn.receipt.failure ?? 'exit'}).`);
  const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(resultTurn.lastMessage)) as unknown;
  const proposal = isRecord(raw) && isRecord(raw.proposal) ? raw.proposal : null;
  const checks = readCriticPreservationChecks(isRecord(proposal?.sourceComparison) ? proposal.sourceComparison.preservationChecks : null, rubric);
  const admitted = validateGeneralImageModelProposal(raw, request);
  if (admitted.kind !== 'critique' || checks === null) throw new Error('Critic did not provide a complete checklist.');
  return { verdict: admitted.verdict, summary: admitted.summary, issues: admitted.issues, rawVerdict: proposal?.verdict,
    checks, crops: crops.map(({ location }) => location), model: CODEX_JUDGE_MODEL, effort, settledMicros: 0,
    sourceSha256: createHash('sha256').update(sourceBytes).digest('hex'), resultSha256: createHash('sha256').update(resultBytes).digest('hex'),
    receipt: resultTurn.receipt };
}

async function main() {
  const [input, output, only] = process.argv.slice(2).filter(arg => arg !== '--');
  if (!input || !output) throw new Error('Usage: replayPreservationCritic.ts <bench-report-dir> <new-output-dir> [comma-separated-run-keys]');
  const report = resolve(input), out = resolve(output);
  const { tasks } = await loadEvalTasks(join(report, 'benchmark-tasks.json'));
  const runs = join(report, 'runs');
  const names = (await readdir(runs)).filter(name => name.endsWith('.json') && (!only || only.split(',').includes(name.slice(0, -5)))).sort();
  if (names.length === 0) throw new Error('No matching recorded trials.');
  await mkdir(out, { mode: 0o700 });
  const abort = new AbortController();
  const stop = () => abort.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const path = CODEX_CLI_DEFAULT_EXECUTABLE;
    const [bytes, sha256, versionLine] = (await installedPlannerProfile('codex-cli', path, { PATH: process.env.PATH })).split(':');
    if (!bytes || !sha256 || !versionLine || !/^codex-cli [0-9.]+$/.test(versionLine)) throw new Error('Invalid Codex CLI version.');
    const executable = await verifyCodexExecutable(path, abort.signal, performance.now() + 10_000, { bytes: Number(bytes), sha256, versionLine, version: versionLine.slice('codex-cli '.length) });
    let next = 0;
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (!abort.signal.aborted && next < names.length) {
        const name = names[next++]!;
        const run = JSON.parse(await readFile(join(runs, name), 'utf8')) as EvalTaskRunRecord;
        const task = tasks.find(item => item.id === run.taskId);
        try {
          if (!task || !run.resultFile) throw new Error('No retained result or matching task.');
          const reviewed = await replay(run, task, join(runs, run.runKey), executable, abort.signal);
          await writeFile(join(out, name), JSON.stringify({ runKey: run.runKey, judgePass: run.judge?.overallPass ?? null, ...reviewed }, null, 2));
          console.log(`${name}: ${reviewed.verdict}`);
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Unknown replay failure.';
          await writeFile(join(out, name), JSON.stringify({ runKey: run.runKey, judgePass: run.judge?.overallPass ?? null, error: message }, null, 2));
          console.error(`${name}: ${message}`);
          process.exitCode = 1;
          if (message === 'Codex subscription usage limit reached.') abort.abort();
        }
      }
    }));
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

void main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
