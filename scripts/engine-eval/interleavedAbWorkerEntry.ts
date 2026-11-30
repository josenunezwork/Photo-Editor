// Copied into each exported arm by runInterleavedAb.ts. Probes the arm's actual packers before loading its worker.
import { createHash } from 'node:crypto';
import { readdir, readFile, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';
import type { GeneralImageLayerSourceRequest } from '@/lib/automation/generalImage/layerSourceProtocol';
import { GENERAL_IMAGE_REMOVAL_SOURCE_ID, GENERAL_IMAGE_REMOVAL_SOURCE_NAME } from '@/lib/automation/generalImage/operationRemoval';
import { executeWorkerLayerSource } from '../generalImageWorker/layerSourceExecutor';
import { prepareMeasuredMarkRemoval } from '../generalImageWorker/measuredMarkRemoval';
import { GENERAL_IMAGE_PYTHON_HELPER_NAMES, prepareGeneralImageProgram } from '../generalImageWorker/pythonPreludes';
import {
  GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools,
} from '../generalImageWorker/pythonToolContext';
import { assertDevPath } from './calibrationData';
import { loadRemovalRouteTasks } from './removalTasks';
import { evalTaskSplit, FRAMING_ROUTE_TASKS } from './taskSets';
import { loadEvalTaskSelection, nearMissPath, resolveEvalPhotoPath } from './tasks';
import { EVAL_TASK_SETS } from './types';

const hash = (algorithm: string, bytes: Uint8Array | string) => createHash(algorithm).update(bytes).digest('hex');

export async function sealAbInputs(args: {
  ids: string[]; tasks: string | null; removal: string | null; nearMiss: string | null;
}) {
  const taskFile = args.tasks ?? resolve('scripts/engine-eval/tasks.json');
  for (const path of [taskFile, args.removal, args.nearMiss]) if (path) assertDevPath(await realpath(path));
  const selected = await loadEvalTaskSelection(taskFile, args.tasks ? ['hard'] : EVAL_TASK_SETS);
  const removal = args.removal ? await loadRemovalRouteTasks(args.removal) : [];
  const tasks = [...selected.tasks, ...removal, ...FRAMING_ROUTE_TASKS]
    .filter(task => args.ids.includes(task.id) && evalTaskSplit(task) === 'dev' && task.status === 'frontier');
  if (tasks.length !== args.ids.length || new Set(tasks.map(task => task.id)).size !== args.ids.length) {
    throw new Error('Pinned arm could not select the same DEV task IDs.');
  }
  const digest = async (path: string) => {
    assertDevPath(path);
    assertDevPath(await realpath(path));
    return hash('sha256', await readFile(path));
  };
  return Object.fromEntries(await Promise.all(tasks.sort((a, b) => a.id.localeCompare(b.id)).map(async task => {
    const paths = [...task.photoPaths, ...(task.referencePhotoPaths ?? [])];
    const photos = await Promise.all(paths.map(path => digest(resolveEvalPhotoPath(path, selected.defaultPhotoRoot))));
    const followup = nearMissPath(task, args.nearMiss);
    return [task.id, { task: hash('sha256', JSON.stringify(task)), photos, followup: followup && await digest(followup) }] as const;
  })));
}

export async function probeArmPrograms() {
  const sourceDirectory = new URL('../generalImageWorker/', import.meta.url);
  const files = (await readdir(sourceDirectory, { recursive: true })).filter(name => name.endsWith('.py')).sort();
  const sources = Object.fromEntries(await Promise.all(files.map(async name => {
    const bytes = await readFile(new URL(name, sourceDirectory));
    const blob = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
    return [name, { blob, sha256: hash('sha256', bytes) }] as const;
  })));
  const programs: Record<string, { sha256: string; characters: number }> = {};
  const pack = (key: string, program: string) => {
    const packed = prepareGeneralImageProgram(program);
    if (!packed) throw new Error(`Cannot pack ${key}.`);
    programs[key] = { sha256: hash('sha256', packed.program), characters: packed.program.length };
  };
  for (const name of GENERAL_IMAGE_PYTHON_HELPER_NAMES) {
    const probe = `def edit(images, context):\n    return ${name}(images, context)\n`;
    pack(`named:${name}`, probe);
  }

  const side = 32;
  const crop = encodeGeneralImagePixels(side, side, new Uint8Array(side * side * 4).fill(255))!;
  const mask = Buffer.alloc(side * side);
  mask[side * (side / 2) + side / 2] = 255;
  const alpha8Base64 = mask.toString('base64');
  const roi = { x: 0, y: 0, width: side, height: side };
  const base = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'packing-probe' };
  const tools = qualifiedGeneralImagePythonTools({
    imageId: 'sha256:' + '0'.repeat(64), revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION,
    inpaintRegion: GENERAL_IMAGE_INPAINT_HELPER_REVISION,
  });
  const probe = async (key: string, request: GeneralImageLayerSourceRequest) => {
    const sent: GeneralImageExperimentRequest[] = [];
    await executeWorkerLayerSource(request, {
      available: async () => true, cancel: async () => {}, qualifiedPythonTools: () => tools,
      experiment: async experiment => {
        sent.push(experiment);
        return { kind: 'candidate', pixels: crop, report: { summary: '', measurements: {} } };
      },
    }, AbortSignal.timeout(5000));
    if (sent.length !== 1) throw new Error(`Expected one packed program for ${key}.`);
    pack(key, sent[0]!.program);
  };
  for (const inpaintQualified of [false, true]) {
    for (const ventGuard of [false, true]) {
      const suffix = `${Number(inpaintQualified)}${Number(ventGuard)}`;
      await probe(`remove-mark:${suffix}`, { ...base, kind: 'remove-mark', crop, alpha8Base64, inpaintQualified, ventGuard });
      const measured = prepareMeasuredMarkRemoval({
        ...base, intentEpoch: 0, program: '',
        assets: [{ ...crop, role: 'source', id: GENERAL_IMAGE_REMOVAL_SOURCE_ID, name: GENERAL_IMAGE_REMOVAL_SOURCE_NAME }],
      }, { crop: roi, mask: roi }, inpaintQualified, ventGuard);
      if (!measured) throw new Error('No measured removal program.');
      pack(`measured-remove-mark:${suffix}`, measured.program);
    }
  }
  for (const requireVerified of [false, true]) {
    await probe(`donor:${Number(requireVerified)}`, { ...base, kind: 'donor', fullPhoto: crop, roi, alpha8Base64, requireVerified });
  }
  await probe('lama', { ...base, kind: 'lama', crop, alpha8Base64 });
  await probe('recolor-surface', { ...base, kind: 'recolor-surface', crop, alpha8Base64, targetRgb: [1, 2, 3],
    strength: 1, featherPx: 0, protectHardware: true, unmixEdges: true });
  await probe('ground-composite', { ...base, kind: 'ground-composite', crop, subjectAlpha8Base64: alpha8Base64,
    floorAlpha8Base64: alpha8Base64, harmonize: 0.6, contact: 0.65 });
  return { sources, programs };
}

async function start() {
  const [mode, ...args] = process.argv.slice(2).filter(argument => argument !== '--');
  if (mode === 'trial') {
    // The one-run token travels through IPC so it never appears in the operating system's argument listing.
    process.send?.({ ready: true });
    const pair = await new Promise<string>(accept => process.once('message', value => accept(String(value))));
    process.disconnect?.();
    process.argv = [process.argv[0]!, 'scripts/engine-eval/run.ts', ...args, '--attach', pair];
    await import('./run');
    return;
  }
  if (mode !== 'worker') throw new Error('Expected an arm worker or trial.');
  const sealAt = args.indexOf('--ab-inputs');
  const sealFile = sealAt < 0 ? null : args.splice(sealAt, 2)[1]!;
  try {
    const inputs = sealFile ? await sealAbInputs(JSON.parse(await readFile(sealFile, 'utf8'))) : null;
    process.send?.({ probe: await probeArmPrograms(), inputs });
  } catch (error) {
    const diagnostic = /^(?:Cannot pack|Expected one packed program for) [\w:-]+\.$/;
    process.send?.({ probeError: error instanceof Error && diagnostic.test(error.message) ? error.message : 'Arm packing probe failed.' });
    process.exitCode = 1;
    process.disconnect?.();
    return;
  }
  process.disconnect?.();
  process.argv = [process.argv[0]!, join(process.cwd(), 'scripts/generalImageWorker/engine.ts'), ...args];
  await import('../generalImageWorker/engine');
}

if (process.argv[1]?.endsWith('/interleavedAbWorkerHarness.entry.ts')) await start();
