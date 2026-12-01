/** Record local source work once, then replay the same bytes and durations through each dispatch width. */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { parseArgs, promisify } from 'node:util';
import { createGeneralImageProgramWorkerSources } from '@/automationRuntime/generalImage/generalImageProgramWorkerSources';
import type { Layer, Raster, ResolvedMatte, RgbCrop, RunSourceFn, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { proposeLayerCandidates, runLayerCompetition, SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageProgram } from '../generalImageWorker/pythonPreludes';
import { readImageRgba, resizeRgbaBilinear } from './imageIo';
import { developmentPath } from './removalPhysicsBank';
import { offlineWorker, rehearsalRasterDigest, startOfflineRunner } from './rehearseStructuredRemoval';

const cases: Readonly<Record<string, Source>> = {
  removal: { op: 'remove-mark', params: { left: 4000, top: 4000, right: 6000, bottom: 6000, inpaintQualified: true, ventGuard: false } },
  recolor: { op: 'recolor-surface', params: { targetRgb: [80, 99, 137], preserveHighlights: true } },
  composite: { op: 'ground-composite', params: {
    left: 2500, top: 2000, right: 7500, bottom: 6600, floorLeft: 500, floorTop: 6600,
    floorRight: 9500, floorBottom: 9000, harmonize: 0.65, contact: 0.5,
  } },
};

type Sample = {
  readonly duration: number;
  readonly workers: number;
  readonly reply: { readonly crop: RgbCrop } | { readonly refusal: SourceUnavailableError };
};

async function replay(
  input: Omit<Parameters<typeof runLayerCompetition>[0], 'runSource' | 'sandboxConcurrency'>,
  samples: readonly Sample[],
  sandboxConcurrency: number,
) {
  let now = 0;
  let step = 0;
  let peak = 0;
  let settled = false;
  let firstPatch: number | null = null;
  const pending: { due: number; release: () => void }[] = [];
  const result = runLayerCompetition({
    ...input,
    sandboxConcurrency,
    runSource: async (source) => {
      const sample = samples[step];
      if (!sample || input.proposals[step++]?.source !== source) throw new Error('Replay used a different source call.');
      await new Promise<void>(release => {
        pending.push({ due: now + sample.duration, release });
        peak = Math.max(peak, pending.length);
      });
      if ('refusal' in sample.reply) throw sample.reply.refusal;
      firstPatch ??= now;
      return sample.reply.crop;
    },
  }).finally(() => { settled = true; });
  void result.catch(() => {});
  while (!settled) {
    await yieldTurn();
    if (settled) break;
    pending.sort((a, b) => a.due - b.due);
    const next = pending.shift();
    if (!next) throw new Error('Dispatch is waiting without a recorded worker call.');
    now = next.due;
    next.release();
  }
  const competition = await result;
  if (!competition || step !== samples.length) throw new Error('Replay did not complete the recorded competition.');
  return {
    peak, firstPatchMs: firstPatch, firstDraftMs: now, finalMs: now,
    winner: competition.winner.proposal.id,
    candidates: competition.candidates.map(candidate => [
      candidate.proposal.id, rehearsalRasterDigest(candidate.raster), rehearsalRasterDigest(candidate.crop),
      createHash('sha256').update(candidate.alpha).digest('hex'),
    ]),
    refused: competition.refused.map(candidate => [candidate.proposal.id, candidate.sourceKind, candidate.reason]),
  };
}

function caseMatte(kind: string, photo: Raster): ResolvedMatte {
  const { width, height } = photo;
  const alpha = new Uint8Array(width * height);
  const box = kind === 'removal' ? [0.40, 0.40, 0.60, 0.55] : [0.25, 0.20, 0.75, 0.66];
  for (let y = Math.ceil(height * box[1]!); y < height * box[3]!; y++) {
    alpha.fill(255, y * width + Math.ceil(width * box[0]!), y * width + Math.ceil(width * box[2]!));
  }
  if (kind === 'composite') {
    for (let y = Math.ceil(height * 0.66); y < height * 0.90; y++) {
      alpha.fill(255, y * width + Math.ceil(width * 0.05), y * width + Math.ceil(width * 0.95));
    }
  }
  return { roi: { x: 0, y: 0, width, height }, alpha, band: computeRing(alpha, width, height, 12), reliable: true };
}

async function main() {
  const { values } = parseArgs({ options: {
    photo: { type: 'string' }, out: { type: 'string' }, image: { type: 'string' },
    context: { type: 'string', default: 'colima-gimpshop-image-agent' },
  } });
  if (!values.photo || !values.out || !values.image) throw new Error('Supply --photo (one named dev photo), --out and --image.');
  const photoPath = await developmentPath(values.photo);
  const output = await developmentPath(values.out, true);
  const context = values.context!;
  const { stdout } = await promisify(execFile)('docker', ['--context', context, 'image', 'inspect', '--format', '{{.Id}}', values.image]);
  const image = stdout.trim();
  if (!/^sha256:[a-f0-9]{64}$/.test(image)) throw new Error('Expected an installed worker image.');
  const baseRaster = resizeRgbaBilinear(await readImageRgba(photoPath), 384, 384);
  const pixels = encodeGeneralImagePixels(baseRaster.width, baseRaster.height, baseRaster.data)!;
  const backend = startOfflineRunner(image, context);
  let maxPackedCharacters = 0;
  let calls = 0;
  const worker = offlineWorker({
    ...backend.runner,
    experiment(request, signal) {
      const prepared = prepareGeneralImageProgram(request.program);
      if (!prepared) throw new Error('Could not pack a candidate worker program.');
      maxPackedCharacters = Math.max(maxPackedCharacters, prepared.program.length);
      calls++;
      return backend.runner.experiment(request, signal);
    },
  });
  const runSource = createGeneralImageProgramWorkerSources(worker, {
    source: { ...pixels, id: 'source', name: 'Development photo', role: 'source' },
    workingBytes: baseRaster.data, nativeSize: baseRaster, assets: [], sceneModel: null,
    layerSources: ['remove-mark', 'donor', 'lama', 'recolor-surface', 'ground-composite'],
    taskId: 'candidate-latency', signal: AbortSignal.timeout(300_000),
    dispatchGenerativeSource: async () => { throw new Error('This replay must never call a provider.'); },
  });
  const receipts = [];
  try {
    for (const [kind, source] of Object.entries(cases)) {
      const layer: Extract<Layer, { kind: 'patch' }> = {
        id: kind, kind: 'patch', where: { part: kind }, source, detail: 'none',
      };
      const matte = caseMatte(kind, baseRaster);
      const proposals = proposeLayerCandidates(layer, {
        inpaintDonorAvailable: true, inpaintLamaAvailable: true, markRemovalAvailable: true,
      });
      const input = { layer, intent: kind, baseRaster, matte, proposals, sharePreviews: false };
      const samples: Sample[] = [];
      const record: RunSourceFn = async (...args) => {
        const started = performance.now();
        const before = calls;
        let reply: Sample['reply'];
        try { reply = { crop: await runSource(...args) }; }
        catch (error) {
          if (!(error instanceof SourceUnavailableError)) throw error;
          reply = { refusal: error };
        }
        samples.push({ duration: performance.now() - started, workers: calls - before, reply });
        if ('refusal' in reply) throw reply.refusal;
        return reply.crop;
      };
      await runLayerCompetition({ ...input, runSource: record, sandboxConcurrency: 1 });
      backend.assertHealthy();
      if (samples.length !== proposals.length || samples.filter(sample => sample.workers > 0).length < 3) {
        throw new Error(`Insufficient recorded worker coverage for ${kind}.`);
      }
      const serial = await replay(input, samples, 1);
      const parallel = await replay(input, samples, 3);
      const comparable = ({ winner, candidates, refused }: typeof serial) => JSON.stringify({ winner, candidates, refused });
      if (serial.peak !== 1 || parallel.peak !== 3 || comparable(serial) !== comparable(parallel)) {
        throw new Error(`Dispatch or byte identity failed for ${kind}.`);
      }
      const receipt = { kind, samples: samples.map(({ duration, workers }) => ({ duration, workers })), serial, parallel };
      receipts.push(receipt);
      console.log(`${kind} from runLayerCompetition: first draft / final ${serial.finalMs.toFixed(1)} → ${parallel.finalMs.toFixed(1)} ms, peak ${serial.peak} → ${parallel.peak}`);
    }
  } finally {
    await backend.close();
  }
  await mkdir(dirname(output), { recursive: true });
  const headroom = GENERAL_IMAGE_LIMITS.maxProgramCharacters - maxPackedCharacters;
  console.log(`Worker calls ${calls}, peak program size ${maxPackedCharacters}, headroom ${headroom} characters.`);
  await writeFile(output, JSON.stringify({ image, calls, maxPackedCharacters, headroom, receipts }, null, 2) + '\n', { flag: 'wx' });
}

await main();
