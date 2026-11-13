/**
 * One real image task from the command line: a PNG and a goal in, the delivered PNG and a receipt out.
 *
 * It runs the production controller against the production worker service in this process, with the planner the
 * launcher flags select (`--planner-provider codex-cli` costs nothing metered), the real sandbox, and optionally the real
 * segmentation runner. Nothing is published to an editor: the canvas is the qualification stub. It is the quick loop for
 * seeing what a planner actually does with a change to the harness.
 *
 *   npm run automation:image-worker:live-task -- --allow-live --image <photo.png> --goal "..." --out <directory> \
 *     --planner-provider codex-cli [--mask mask.png] [--toolkit-image <tag>] [--sam31-python ... --sam31-checkpoint ... --sam31-code-root ...]
 *     [--image-provider gemini --image-cost-micros <per call> --max-image-cost-micros <per task>]
 *
 * The receipt says what the task reserved against each limit (upper bounds: the provider decides the final charge)
 * and when each step happened, in seconds since the task started.
 */
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImageExperimentOutcome, type GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { GeneralImageDockerRunner } from './dockerRunner';
import { createGeneralImageLauncherBackend, generalImageLauncherBackendConfiguration, generalImagePlannerUsesCli, type GeneralImageLauncherBackendConfiguration } from './launcherBackend';
import { GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION } from './pythonToolContext';
import { createQualificationCanvasStub } from './qualification/harness';
import { Sam31Runner } from './sam31Runner';
import { createGeneralImageWorkerService } from './service';

const ORIGIN = 'http://127.0.0.1:5173';
const DEFAULT_SOCKET = '/Users/josenunez/.colima/gimpshop-image-agent/docker.sock';
const exec = promisify(execFile);

export interface LiveTaskOptions {
  readonly image: string; readonly mask: string | null; readonly goal: string; readonly out: string;
  readonly dockerSocket: string; readonly toolkitImage: string | null; readonly maxModelCostMicros: number;
  /** The task's image-service allowance; 0 (the default) means the task never asks the image service. */
  readonly maxImageCostMicros: number;
  readonly sam31: Readonly<{ python: string; checkpoint: string; codeRoot: string }> | null;
}

/** Parses this tool's own flags; the launcher's planner and image flags are read from the same argument list separately. */
export function liveTaskOptions(args: readonly string[]): LiveTaskOptions {
  const value = (name: string): string | null => {
    const at = args.indexOf(name); if (at < 0) return null;
    const next = args[at + 1]; if (!next || next.startsWith('--')) throw new Error(`Invalid ${name} value.`); return next;
  };
  if (!args.includes('--allow-live')) throw new Error('A live task calls a real model: pass --allow-live.');
  const image = value('--image'), goal = value('--goal'), out = value('--out'), mask = value('--mask');
  if (!image || !goal || !out) throw new Error('A live task needs --image <png>, --goal <text> and --out <directory>.');
  for (const [name, path] of [['--image', image], ['--out', out], ['--mask', mask]] as const) if (path !== null && !isAbsolute(path)) throw new Error(`${name} must be an absolute path.`);
  if (goal.trim().length === 0 || goal.length > 4000) throw new Error('--goal must be 1 to 4000 characters.');
  const cost = value('--max-model-cost-micros'), maxModelCostMicros = cost === null ? 1_260_000 : Number(cost);
  if (!Number.isSafeInteger(maxModelCostMicros) || maxModelCostMicros < 1000 || maxModelCostMicros > 20_000_000) throw new Error('Invalid --max-model-cost-micros value.');
  const imageCost = value('--max-image-cost-micros'), maxImageCostMicros = imageCost === null ? 0 : Number(imageCost);
  if (!Number.isSafeInteger(maxImageCostMicros) || maxImageCostMicros < 0 || maxImageCostMicros > 20_000_000) throw new Error('Invalid --max-image-cost-micros value.');
  const sam = [value('--sam31-python'), value('--sam31-checkpoint'), value('--sam31-code-root')];
  if (sam.some(Boolean) && !sam.every(Boolean)) throw new Error('Segmentation needs --sam31-python, --sam31-checkpoint and --sam31-code-root together.');
  return Object.freeze({
    image, mask, goal, out, dockerSocket: value('--docker-socket') ?? DEFAULT_SOCKET, toolkitImage: value('--toolkit-image'), maxModelCostMicros, maxImageCostMicros,
    sam31: sam.every(Boolean) ? Object.freeze({ python: sam[0]!, checkpoint: sam[1]!, codeRoot: sam[2]! }) : null,
  });
}

/** An image allowance needs an image service to spend it on: the launcher's `--image-cost-micros` per-call ceiling. */
export function liveTaskImageServiceCheck(options: Pick<LiveTaskOptions, 'maxImageCostMicros'>, planner: Pick<GeneralImageLauncherBackendConfiguration, 'imageCost'>): void {
  if (options.maxImageCostMicros > 0 && planner.imageCost === null) throw new Error('--max-image-cost-micros needs an image service: pass --image-cost-micros (and --image-provider).');
  if (options.maxImageCostMicros > 0 && planner.imageCost !== null && options.maxImageCostMicros < planner.imageCost) throw new Error('--max-image-cost-micros must cover at least one image request (--image-cost-micros).');
}

/** Seconds since the task started, to a tenth, for the receipt's steps; 0 before it starts. */
export function liveTaskSeconds(startedAt: number | null, now: number): number {
  return startedAt === null ? 0 : Math.max(0, Math.round((now - startedAt) / 100) / 10);
}

/** What the task reserved against each limit. Reservations are upper bounds; the provider decides the final charge. */
export function liveTaskSpend(view: Pick<GeneralImageTaskView, 'modelCostMicros' | 'imageCostMicros'>, options: Pick<LiveTaskOptions, 'maxModelCostMicros' | 'maxImageCostMicros'>) {
  return { modelCostMicros: view.modelCostMicros, maxModelCostMicros: options.maxModelCostMicros, imageCostMicros: view.imageCostMicros, maxImageCostMicros: options.maxImageCostMicros };
}

/** What a refused request asked for, without its pixels or program text. */
export function refusedRequest(body: unknown): unknown {
  if (typeof body !== 'string') return null;
  try {
    const value = JSON.parse(body) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(value).filter(([key]) => ['operation', 'targetRegionId', 'maskRegionIds', 'role', 'routing', 'intentEpoch'].includes(key)));
  } catch { return null; }
}

async function pngAsset(path: string, id: 'source' | 'mask'): Promise<GeneralImageAsset> {
  const pixels = await decodePngPixels(new Uint8Array(await readFile(path)));
  if (pixels.width * pixels.height > GENERAL_IMAGE_LIMITS.maxPixels) throw new Error(`${path} is larger than ${GENERAL_IMAGE_LIMITS.maxPixels} pixels.`);
  const encoded = encodeGeneralImagePixels(pixels.width, pixels.height, pixels.data);
  if (!encoded) throw new Error(`${path} could not be read as RGBA pixels.`);
  return { id, name: id === 'source' ? 'Photo' : 'Mask', role: id, ...encoded };
}

async function runLiveTask(args: readonly string[]): Promise<void> {
  const options = liveTaskOptions(args), planner = generalImageLauncherBackendConfiguration(args);
  liveTaskImageServiceCheck(options, planner);
  if (!generalImagePlannerUsesCli(planner.plannerProvider) && !process.env.OPENAI_API_KEY && !process.env.GEMINI_API_KEY && !process.env.GOOGLE_API_KEY) throw new Error('An API planner needs its key in the environment; a CLI planner needs none.');
  await mkdir(options.out, { recursive: true });
  const source = await pngAsset(options.image, 'source'), mask = options.mask ? await pngAsset(options.mask, 'mask') : null;
  if (mask && (mask.width !== source.width || mask.height !== source.height)) throw new Error('--mask must have the image dimensions.');
  // The named helpers are advertised only for the toolkit image, identified by the id Docker reports for the tag.
  const toolkit = options.toolkitImage
    ? { image: options.toolkitImage, pythonToolQualification: { imageId: (await exec('docker', ['--host', `unix://${options.dockerSocket}`, 'inspect', '--format', '{{.Id}}', options.toolkitImage])).stdout.trim(), revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION } }
    : {};
  const runner = new GeneralImageDockerRunner({ dockerSocket: options.dockerSocket, ...toolkit });
  if (!await runner.available()) throw new Error('The sandbox is unavailable: start the container runtime and check --docker-socket and --toolkit-image.');
  const steps: unknown[] = [];
  // Set just before the task starts; each step carries its seconds since then.
  let taskStartedAt: number | null = null;
  const at = (): number => liveTaskSeconds(taskStartedAt, Date.now());
  const experiment = runner.experiment.bind(runner);
  runner.experiment = async (request, signal): Promise<GeneralImageExperimentOutcome> => {
    const outcome = await experiment(request, signal);
    steps.push({ kind: 'experiment', seconds: at(), assets: request.assets.map(asset => `${asset.id}:${asset.role}`), program: request.program.split('\n').filter(line => !line.startsWith('import zlib as _gp_z')).join('\n'), outcome: outcome.kind === 'candidate' ? outcome.report : outcome });
    return outcome;
  };
  const sam31 = options.sam31 ? new Sam31Runner(options.sam31) : undefined;
  const backend = createGeneralImageLauncherBackend(planner, process.env, 'live-task');
  // The launcher prints why a CLI planner is unavailable (not signed in, usage limit, unapproved build) on stderr.
  const token = 'd'.repeat(64);
  const service = createGeneralImageWorkerService({ backend, runner, ...(sam31 ? { sam31 } : {}), origin: ORIGIN, token, workerId: 'live-task' });
  await service.listen();
  const original = globalThis.fetch;
  // The worker admits one origin; a refusal it sends is kept, because a refused step otherwise shows only as a failed turn.
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers); headers.set('Origin', ORIGIN);
    const response = await original(input, { ...init, headers });
    const url = String(input);
    if (url.startsWith('http://127.0.0.1') && response.status !== 200 && !url.endsWith('/cancel')) steps.push({ kind: 'refused', seconds: at(), route: url.split('/v1/')[1] ?? url, status: response.status, body: (await response.clone().text()).slice(0, 200), asked: refusedRequest(init?.body) });
    return response;
  }) as typeof fetch;
  try {
    // Segmentation loads in the background after listen; a task started before it is ready is never offered regions.
    if (sam31) { const from = Date.now(); while (sam31.snapshot().state !== 'ready' && Date.now() - from < 180_000) await new Promise(resolve => setTimeout(resolve, 500)); if (sam31.snapshot().state !== 'ready') throw new Error('Segmentation did not become ready.'); }
    const controller = createGeneralImageTaskController(createGeneralImageWorkerClient(service.pairUri), createQualificationCanvasStub().port, { createTaskId: () => 'live-task' });
    let firstCandidateSeconds: number | null = null;
    const watch = controller.subscribe(() => { if (firstCandidateSeconds === null && controller.getSnapshot().candidates.length > 0) firstCandidateSeconds = at(); });
    const started = Date.now(); taskStartedAt = started;
    await controller.start({ goal: options.goal, assets: mask ? [source, mask] : [source], binding: { documentId: 'live-task', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: options.maxImageCostMicros, maxModelCostMicros: options.maxModelCostMicros });
    watch();
    const view = controller.getSnapshot();
    const delivered = view.candidates.find(candidate => candidate.id === view.selectedCandidateId) ?? null;
    // Every candidate is kept, not only the delivered one: a result the task declined to deliver is often the one to look at.
    for (const candidate of view.candidates) {
      const pixels = decodeGeneralImagePixels(candidate.pixels);
      if (pixels) await writeFile(join(options.out, `${candidate.id}.png`), encodeRgba8Png({ width: candidate.pixels.width, height: candidate.pixels.height, data: pixels }));
    }
    const bytes = delivered ? decodeGeneralImagePixels(delivered.pixels) : null;
    if (delivered && bytes) await writeFile(join(options.out, 'result.png'), encodeRgba8Png({ width: delivered.pixels.width, height: delivered.pixels.height, data: bytes }));
    const receipt = {
      plannerProvider: planner.plannerProvider, goal: options.goal, seconds: Math.round((Date.now() - started) / 1000), phase: view.phase, terminalReason: view.terminalReason ?? null, summary: view.summary,
      modelCalls: view.modelCalls, ...liveTaskSpend(view, options), firstCandidateSeconds, delivered: delivered ? { candidateId: delivered.id, basis: view.delivery?.basis ?? null, file: 'result.png' } : null,
      candidates: view.candidates.map(candidate => ({ id: candidate.id, file: `${candidate.id}.png`, review: candidate.review, hardChecks: candidate.hardChecks, reviewSummary: candidate.reviewSummary })),
      regions: (view.regions ?? []).map(region => ({ id: region.id, coverage: region.coverage, bounds: region.bounds })), steps,
    };
    await writeFile(join(options.out, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
    process.stdout.write(JSON.stringify({ ...receipt, steps: steps.length }) + '\n');
    controller.dispose();
  } finally {
    globalThis.fetch = original;
    await service.close(); await runner.drain(); await sam31?.close().catch(() => undefined);
  }
}

// This file is a CLI entry point; Vitest imports the option parser without starting a task.
if (!process.env.VITEST) await runLiveTask(process.argv.slice(2));
