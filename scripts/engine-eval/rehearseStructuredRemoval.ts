/** Run the local removal sources without a planner, image service or judge. */
import { execFile, spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { dilateSquare } from '@/lib/automation/generalImage/criticCoverageKernel';
import { overlayStrokeFootprint } from '@/lib/automation/generalImage/overlayStrokeFootprint';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { fillMatchRing } from '@/lib/automation/generalImage/sources/fillSource';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentOutcome } from '@/lib/automation/generalImage/types';
import { executeWorkerLayerSource } from '../generalImageWorker/layerSourceExecutor';
import { prepareGeneralImageProgram } from '../generalImageWorker/pythonPreludes';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from '../generalImageWorker/pythonToolContext';
import type { GeneralImageComputeRunner } from '../generalImageWorker/service';
import { ciede2000Rgb } from './forge';
import { readImageRgba, writePngRgba } from './imageIo';

const exec = promisify(execFile);
const python = fileURLToPath(new URL('./rehearseStructuredRemoval.py', import.meta.url));
const methods = ['remove-mark', 'donor', 'lama', 'fill'] as const;
type Method = typeof methods[number];
interface Attempt {
  readonly delivered: boolean;
  readonly wallSeconds: number;
  readonly reason?: string;
  readonly exceptionClass?: string;
  readonly measurements?: Readonly<Record<string, number>>;
}
interface RehearsalCase { readonly id: string; readonly opaque: boolean }

const DRIVER = `
import io, json, sys
import bootstrap
input_stream = sys.stdin
for line in input_stream:
    sys.stdin = io.StringIO(line)
    try:
        result = bootstrap.main()
    except ValueError as error:
        result = bootstrap.diagnostic(error, 'runtime', '')
    print(json.dumps(result), flush=True)
`;

function startOfflineRunner(image: string, dockerContext: string) {
  const process = spawn('docker', [
    '--context', dockerContext, 'run', '--pull', 'never', '--rm', '-i', '--network', 'none',
    '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--pids-limit', '32', '--memory', '512m', '--cpus', '1', '--user', '65534:65534',
    '--tmpfs', '/tmp:rw,noexec,nosuid,size=67108864', '--workdir', '/opt/gimpshop',
    '--entrypoint', 'python', image, '-u', '-c', DRIVER,
  ], { stdio: ['pipe', 'pipe', 'inherit'] });
  const completed = once(process, 'close');
  const replies = createInterface({ input: process.stdout })[Symbol.asyncIterator]();
  let exceptionClass: string | undefined;
  const runner: GeneralImageComputeRunner = {
    qualifiedPythonTools: () => qualifiedGeneralImagePythonTools({
      imageId: image,
      revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION,
      inpaintRegion: GENERAL_IMAGE_INPAINT_HELPER_REVISION,
    }),
    available: async () => true,
    cancel: async () => {},
    async experiment(request) {
      const prepared = prepareGeneralImageProgram(request.program);
      if (!prepared) throw new Error('Worker program exceeds the character limit.');
      const line = replies.next();
      process.stdin.write(JSON.stringify({ ...request, program: prepared.program }) + '\n');
      const reply = await line;
      if (reply.done) throw new Error('The offline sandbox exited during an experiment.');
      const outcome = JSON.parse(reply.value) as GeneralImageExperimentOutcome;
      if (outcome.kind === 'refused') exceptionClass = outcome.diagnostic.exceptionClass ?? undefined;
      return outcome;
    },
  };
  return {
    runner,
    diagnostic() {
      const value = exceptionClass;
      exceptionClass = undefined;
      return value;
    },
    async close() {
      process.stdin.end();
      const [code] = await completed;
      if (code !== 0) throw new Error(`Offline sandbox exited with code ${code}.`);
    },
  };
}

export function makeStructuredRehearsalMask(
  rgba: Uint8Array, width: number, height: number, ink: Uint8Array, opaque: boolean,
): Uint8Array {
  if (opaque) return ink;
  // A detector's stroke core is simulated by the high-opacity part of the planted ink.
  const peak = ink.reduce((max, value) => Math.max(max, value), 0);
  const core = ink.map(value => value >= peak * 0.8 ? 255 : 0);
  return overlayStrokeFootprint(rgba, width, height, null, core)?.alpha ?? core;
}

async function scoreRehearsal(out: string): Promise<void> {
  const { stdout: summary } = await exec('python3', [python, 'score', '--out', out]);
  type ScoredCase = RehearsalCase & { readonly methods: Record<string, Attempt & { readonly outsideMaxDelta: number; maskedDeltaE2000?: number }> };
  const scorePath = join(out, 'scores.json');
  const cases = JSON.parse(await readFile(scorePath, 'utf8')) as ScoredCase[];
  for (const item of cases) {
    const route = item.methods.routed!;
    const chosen = methods.findIndex(method => method === route.reason);
    const attempted: readonly Method[] = chosen < 0 ? methods : methods.slice(0, chosen + 1);
    item.methods.routed = {
      ...route, wallSeconds: attempted.reduce<number>((sum, method) => sum + item.methods[method]!.wallSeconds, 0),
    };
    const path = join(out, item.id);
    const [clean, ink, source] = await Promise.all([
      readImageRgba(join(path, 'clean.png')), readImageRgba(join(path, 'truth.png')), readImageRgba(join(path, 'marked.png')),
    ]);
    const support: number[] = [];
    for (let i = 0; i < ink.data.length; i += 4) if (ink.data[i]! > 4) support.push(i);
    for (const [method, attempt] of Object.entries(item.methods)) {
      const output = attempt.delivered ? await readImageRgba(join(path, `${method}.png`)) : source;
      let delta = 0;
      for (const i of support) {
        delta += ciede2000Rgb(
          clean.data[i]!, clean.data[i + 1]!, clean.data[i + 2]!,
          output.data[i]!, output.data[i + 1]!, output.data[i + 2]!,
        );
      }
      attempt.maskedDeltaE2000 = delta / support.length;
    }
  }
  const routedDeltaE = cases.reduce((sum, item) => sum + item.methods.routed!.maskedDeltaE2000!, 0) / cases.length;
  const report = summary + `Mean routed CIEDE2000: ${routedDeltaE.toFixed(3)}\n`;
  await writeFile(scorePath, JSON.stringify(cases, null, 2) + '\n');
  await writeFile(join(out, 'summary.txt'), report);
  process.stdout.write(report);
  const exteriorViolation = cases.find(item => Object.values(item.methods).some(attempt => attempt.outsideMaxDelta > 0));
  if (exteriorViolation) throw new Error(`${exteriorViolation.id} changed pixels outside its mask or changed source alpha.`);
}

async function main() {
  const { values } = parseArgs({ options: {
    out: { type: 'string' }, 'photo-root': { type: 'string' }, 'docker-image': { type: 'string' },
    'docker-context': { type: 'string', default: 'colima-gimpshop-image-agent' },
    'score-existing': { type: 'boolean' },
  } });
  if (!values.out) throw new Error('Supply --out.');
  const out = resolve(values.out);
  if (values['score-existing']) return scoreRehearsal(out);
  if (!values['photo-root'] || !values['docker-image']) throw new Error('Supply --photo-root and --docker-image.');
  const dockerContext = values['docker-context']!;
  const tag = values['docker-image'];
  const { stdout } = await exec('docker', ['--context', dockerContext, 'image', 'inspect', tag, '--format', '{{.Id}}']);
  const imageId = stdout.trim();
  await mkdir(out, { recursive: true });
  await exec('python3', [python, 'prepare', '--out', out, '--photo-root', values['photo-root']]);
  const cases = JSON.parse(await readFile(join(out, 'cases.json'), 'utf8')) as RehearsalCase[];
  const results: Record<string, Record<string, Attempt>> = {};
  const backend = startOfflineRunner(imageId, dockerContext);
  try {
    for (const item of cases) {
      const path = join(out, item.id);
      const { width, height, data } = await readImageRgba(join(path, 'marked.png'));
      const ink = (await readImageRgba(join(path, 'ink.png'))).data.filter((_, i) => i % 4 === 0);
      const roi = { x: 0, y: 0, width, height };
      const alpha = makeStructuredRehearsalMask(data, width, height, ink, item.opaque);
      const maskRgba = new Uint8Array(data.length);
      for (let i = 0; i < alpha.length; i++) maskRgba.set([alpha[i]!, alpha[i]!, alpha[i]!, 255], i * 4);
      await writePngRgba(join(path, 'edit.png'), { width, height, data: maskRgba });
      const alpha8Base64 = Buffer.from(alpha).toString('base64');
      const crop = encodeGeneralImagePixels(width, height, data);
      if (!crop) throw new Error(`Invalid crop for ${item.id}.`);
      const common = { version: GENERAL_IMAGE_PROTOCOL, taskId: item.id, alpha8Base64 } as const;
      const attempts: Record<string, Attempt> = {};
      results[item.id] = attempts;
      let routed: Method | undefined;
      for (const method of methods) {
        const start = performance.now();
        let output: Uint8Array | null;
        let measurements: Attempt['measurements'];
        let reason: string | undefined;
        if (method === 'fill') {
          try {
            const ring = dilateSquare(alpha, width, height, 12).map(value => value * 255);
            output = fillMatchRing({ width, height, roi, data }, alpha, ring).data;
          } catch (error) {
            reason = String(error);
            output = null;
          }
        } else {
          const request = method === 'donor'
            ? { ...common, kind: method, fullPhoto: crop, roi, requireVerified: true } as const
            : method === 'remove-mark'
              ? { ...common, kind: method, crop, inpaintQualified: true, ventGuard: false } as const
              : { ...common, kind: method, crop } as const;
          const result = await executeWorkerLayerSource(request, backend.runner, AbortSignal.timeout(60_000));
          output = result.kind === 'pixels' ? decodeGeneralImagePixels(result.pixels) : null;
          if (result.kind === 'refused') reason = result.reason;
          else measurements = result.measurements;
        }
        attempts[method] = { delivered: output !== null, wallSeconds: (performance.now() - start) / 1000,
          reason, measurements, exceptionClass: backend.diagnostic() };
        if (output) {
          await writePngRgba(join(path, `${method}.png`), { width, height, data: output });
          if (!routed) {
            routed = method;
            await writePngRgba(join(path, 'routed.png'), { width, height, data: output });
          }
        }
      }
      attempts.routed = routed ? { ...attempts[routed]!, reason: routed } : { delivered: false, wallSeconds: 0 };
      process.stdout.write(`${item.id} ${routed ?? 'refused'}\n`);
    }
  } finally {
    await backend.close();
  }
  const { stdout: sha } = await exec('git', ['rev-parse', 'HEAD']);
  await writeFile(join(out, 'run.json'), JSON.stringify({ imageId, tag, revision: sha.trim() }) + '\n');
  await writeFile(join(out, 'attempts.json'), JSON.stringify(results, null, 2) + '\n');
  await scoreRehearsal(out);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
