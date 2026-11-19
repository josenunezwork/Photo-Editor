/**
 * Offline command-line entrypoint for authoring and proving `project-capability-v1` programs over
 * a folder of photos using a scripted author read from a JSON file of candidate programs.
 *
 * Performs zero network calls and reads zero provider keys. Photos are loaded in sorted relative
 * filename order (symlinks refused), split deterministically into leading `samples` and trailing
 * `heldOut`, compiled with `capabilityCompiler`, and run inside the Node `--permission` child-process
 * sandbox (`openNodeCapabilitySandbox`). Prints one line per attempt and the final proof path.
 *
 * Fail direction: missing/malformed CLI flags, symlinked inputs, output paths inside the photo
 * directory, undecodable photos, or unproven/refused authoring runs return exit code 1.
 *
 * Pointer: `src/lib/automation/generalImage/capability/capabilityAuthoring.ts` implements the
 * authoring loop; `scripts/catalogue/capabilityNodeSandbox.ts` supplies the OS-isolated sandbox.
 */
import { mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PNG } from 'pngjs';

import {
  authorCapability,
  DEFAULT_CAPABILITY_AUTHORING_MAX_ATTEMPTS,
  type CapabilityAuthorFn,
  type CapabilityAuthoringAttemptRecord,
  type CapabilityAuthoringLimits,
  type CapabilityAuthoringResult,
  type CapabilityAuthoringSample,
  type CapabilityAuthoringTask,
  type CapabilityAuthorResponse,
} from '@/lib/automation/generalImage/capability/capabilityAuthoring';
import {
  serializeSavedCapability,
  type CapabilityNamedPhoto,
  type CapabilityTaskKind,
} from '@/lib/automation/generalImage/capability/capabilityProof';
import type {
  CapabilityMeasurementSpec,
  CapabilityRegionBound,
} from '@/lib/automation/generalImage/capability/capabilityProtocol';
import type {
  CapabilityExpectedAnswer,
  CapabilityMaskBox,
  CapabilityMaskThresholds,
} from '@/lib/automation/generalImage/capability/capabilityScoring';

import { openNodeCapabilitySandbox } from './catalogue/capabilityNodeSandbox';
import { decodeSource } from './marketplaceBatch/decode';

export interface ScriptedCandidateProgram {
  readonly source: string;
  readonly setReducerSource?: string;
}

interface RawMaskExpectedSpec {
  readonly referenceMaskPng?: string;
  readonly mustCoverBoxes?: readonly CapabilityMaskBox[];
  readonly mustStayClearBoxes?: readonly CapabilityMaskBox[];
  readonly expectEmpty?: boolean;
}

interface RawMeasureExpectedSpec {
  readonly min: readonly number[];
  readonly max: readonly number[];
}

interface RawVerdictExpectedSpec {
  readonly pass: boolean;
  readonly allowedReasonCodes?: readonly number[];
}

type RawExpectedSpec = RawMaskExpectedSpec | RawMeasureExpectedSpec | RawVerdictExpectedSpec;

export interface CapabilityAuthorCliTaskFile {
  readonly kind: CapabilityTaskKind;
  readonly sentence: string;
  readonly capabilityId?: string;
  readonly name?: string;
  readonly maskKind?: 'exclusion-mask' | 'subject-mask';
  readonly regionBound?: CapabilityRegionBound;
  readonly measurementSpec?: CapabilityMeasurementSpec;
  readonly useSetSummary?: boolean;
  readonly maskThresholds?: Partial<CapabilityMaskThresholds>;
  readonly sampleCount?: number;
  readonly maxAttempts?: number;
  readonly maxCodeBytes?: number;
  readonly maxMemoryBytes?: number;
  readonly maxFuel?: number;
  readonly maxMilliseconds?: number;
  readonly expectedByFile?: Readonly<Record<string, RawExpectedSpec>>;
  readonly defaultExpected?: RawExpectedSpec;
}

export interface CapabilityAuthorCliIo {
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
}

export interface CapabilityAuthorCliResult {
  readonly exitCode: number;
  readonly proofPath: string | null;
  readonly authoring: CapabilityAuthoringResult | null;
}

interface ParsedCliArgs {
  readonly photosDir: string;
  readonly candidatesPath: string;
  readonly taskPath: string;
  readonly outPath: string;
  readonly maxAttempts?: number;
  readonly sampleCount?: number;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInsideDir(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`));
}

async function resolveTargetPath(targetPath: string): Promise<string> {
  const absolute = resolve(targetPath);
  let ancestor = dirname(absolute);
  const tail: string[] = [relative(ancestor, absolute)];
  for (;;) {
    try {
      ancestor = await realpath(ancestor);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const parent = dirname(ancestor);
      if (parent === ancestor) break;
      tail.unshift(relative(parent, ancestor));
      ancestor = parent;
    }
  }
  return join(ancestor, ...tail);
}

export function parseCapabilityAuthorArgs(argv: readonly string[]): ParsedCliArgs {
  let photosDir = '';
  let candidatesPath = '';
  let taskPath = '';
  let outPath = '';
  let maxAttempts: number | undefined;
  let sampleCount: number | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]!;
    const next = argv[i + 1];
    const requireValue = (): string => {
      if (next === undefined || next.startsWith('--')) {
        throw new Error(`Missing value for ${flag}.`);
      }
      i += 1;
      return next;
    };
    if (flag === '--photos') {
      photosDir = requireValue();
    } else if (flag === '--candidates') {
      candidatesPath = requireValue();
    } else if (flag === '--task') {
      taskPath = requireValue();
    } else if (flag === '--out') {
      outPath = requireValue();
    } else if (flag === '--max-attempts') {
      const parsed = Number(requireValue());
      if (!Number.isSafeInteger(parsed) || parsed < 1) {
        throw new Error('--max-attempts must be a positive integer.');
      }
      maxAttempts = parsed;
    } else if (flag === '--sample-count') {
      const parsed = Number(requireValue());
      if (!Number.isSafeInteger(parsed) || parsed < 1) {
        throw new Error('--sample-count must be a positive integer.');
      }
      sampleCount = parsed;
    } else {
      throw new Error(`Unknown option: ${flag}`);
    }
  }

  if (!photosDir || !candidatesPath || !taskPath || !outPath) {
    throw new Error(
      'Usage: capability-author --photos <dir> --candidates <file.json> --task <task.json> --out <proof.json> [--sample-count <n>] [--max-attempts <n>]',
    );
  }
  return { photosDir, candidatesPath, taskPath, outPath, maxAttempts, sampleCount };
}

/** Loads all PNG/JPEG photos under `photosDir` in deterministic sorted relative path order. */
export async function loadSortedPhotosFromDirectory(photosDir: string): Promise<readonly CapabilityNamedPhoto[]> {
  const root = await realpath(photosDir);
  const relPaths: string[] = [];

  const walk = async (dir: string): Promise<void> => {
    const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    for (const entry of entries) {
      if (entry.isSymbolicLink()) {
        throw new Error(`Refusing symlink in photos directory: ${entry.name}`);
      }
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile() && /\.(png|jpe?g)$/iu.test(extname(entry.name))) {
        relPaths.push(relative(root, full).split(sep).join('/'));
      }
    }
  };

  await walk(root);
  relPaths.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (relPaths.length < 2) {
    throw new Error('At least 2 PNG/JPEG photos are required to split samples and held-out sets.');
  }

  const photos: CapabilityNamedPhoto[] = [];
  for (const rel of relPaths) {
    const raw = await readFile(join(root, rel));
    const decoded = decodeSource(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
    if (!decoded.ok) {
      throw new Error(`Failed to decode photo '${rel}': ${decoded.reason}`);
    }
    photos.push(Object.freeze({
      id: rel,
      width: decoded.source.width,
      height: decoded.source.height,
      rgba: decoded.source.rgba,
    }));
  }
  return Object.freeze(photos);
}

/** Reads scripted candidate programs from JSON (`{ candidates: [...] }` or `[...]`). */
export async function loadScriptedCandidates(candidatesPath: string): Promise<readonly ScriptedCandidateProgram[]> {
  const rawText = await readFile(candidatesPath, 'utf8');
  const parsed: unknown = JSON.parse(rawText);
  const list = Array.isArray(parsed)
    ? parsed
    : (isPlainRecord(parsed) && Array.isArray(parsed.candidates) ? parsed.candidates : null);
  if (!list || list.length === 0) {
    throw new Error('Candidates file must contain a non-empty array of candidate programs.');
  }
  const out: ScriptedCandidateProgram[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (typeof item === 'string') {
      out.push(Object.freeze({ source: item }));
      continue;
    }
    if (isPlainRecord(item) && typeof item.source === 'string') {
      if (item.setReducerSource !== undefined && typeof item.setReducerSource !== 'string') {
        throw new Error(`Candidate[${i}].setReducerSource must be a string when present.`);
      }
      out.push(Object.freeze({
        source: item.source,
        ...(typeof item.setReducerSource === 'string' ? { setReducerSource: item.setReducerSource } : {}),
      }));
      continue;
    }
    throw new Error(`Candidate[${i}] must be a source string or { source, setReducerSource? } object.`);
  }
  return Object.freeze(out);
}

async function resolveExpectedForPhoto(
  kind: CapabilityTaskKind,
  raw: RawExpectedSpec,
  photo: CapabilityNamedPhoto,
  taskDir: string,
): Promise<CapabilityExpectedAnswer> {
  if (kind === 'mask') {
    const spec = raw as RawMaskExpectedSpec;
    let referenceMask: Uint8Array | undefined;
    if (typeof spec.referenceMaskPng === 'string' && spec.referenceMaskPng.length > 0) {
      const maskPath = resolve(taskDir, spec.referenceMaskPng);
      const pngBytes = await readFile(maskPath);
      const png = PNG.sync.read(pngBytes);
      if (png.width !== photo.width || png.height !== photo.height) {
        throw new Error(`Reference mask '${spec.referenceMaskPng}' dimensions do not match '${photo.id}'.`);
      }
      const mask = new Uint8Array(photo.width * photo.height);
      for (let i = 0; i < mask.length; i += 1) {
        mask[i] = png.data[i * 4]! > 127 ? 255 : 0;
      }
      referenceMask = mask;
    }
    return Object.freeze({
      kind: 'mask',
      ...(referenceMask !== undefined ? { referenceMask } : {}),
      ...(spec.mustCoverBoxes !== undefined ? { mustCoverBoxes: spec.mustCoverBoxes } : {}),
      ...(spec.mustStayClearBoxes !== undefined ? { mustStayClearBoxes: spec.mustStayClearBoxes } : {}),
      ...(spec.expectEmpty !== undefined ? { expectEmpty: spec.expectEmpty } : {}),
    });
  }
  if (kind === 'measure') {
    const spec = raw as RawMeasureExpectedSpec;
    return Object.freeze({
      kind: 'measure',
      min: spec.min,
      max: spec.max,
    });
  }
  const spec = raw as RawVerdictExpectedSpec;
  return Object.freeze({
    kind: 'verdict',
    pass: spec.pass,
    ...(spec.allowedReasonCodes !== undefined ? { allowedReasonCodes: spec.allowedReasonCodes } : {}),
  });
}

function formatAttemptLine(rec: CapabilityAuthoringAttemptRecord, maxAttempts: number): string {
  const heldPart = rec.heldOutPassed !== null && rec.heldOutTotal !== null
    ? `${rec.heldOutPassed}/${rec.heldOutTotal}`
    : '-';
  return `attempt ${rec.attempt}/${maxAttempts}: ${rec.outcome} | samples ${rec.samplesPassed}/${rec.samplesTotal} | held-out ${heldPart} | ${rec.reason}`;
}

export async function runCapabilityAuthorCli(
  argv: readonly string[],
  io: CapabilityAuthorCliIo = {
    stdout: (line) => process.stdout.write(`${line}\n`),
    stderr: (line) => process.stderr.write(`${line}\n`),
  },
): Promise<CapabilityAuthorCliResult> {
  let args: ParsedCliArgs;
  try {
    args = parseCapabilityAuthorArgs(argv);
  } catch (err) {
    io.stderr(err instanceof Error ? err.message : String(err));
    return { exitCode: 1, proofPath: null, authoring: null };
  }

  try {
    const photosRoot = await realpath(args.photosDir);
    const resolvedOut = await resolveTargetPath(args.outPath);
    if (isInsideDir(photosRoot, resolvedOut)) {
      throw new Error('Output proof path must be outside the input photos directory.');
    }

    const taskPath = await realpath(args.taskPath);
    const taskDir = dirname(taskPath);
    const taskFile = JSON.parse(await readFile(taskPath, 'utf8')) as CapabilityAuthorCliTaskFile;
    if (!isPlainRecord(taskFile) || typeof taskFile.kind !== 'string' || typeof taskFile.sentence !== 'string') {
      throw new Error('Task file must specify kind and sentence.');
    }

    const [photos, candidates] = await Promise.all([
      loadSortedPhotosFromDirectory(photosRoot),
      loadScriptedCandidates(args.candidatesPath),
    ]);

    const sampleCount = args.sampleCount
      ?? taskFile.sampleCount
      ?? Math.max(1, Math.floor(photos.length / 2));
    if (!Number.isSafeInteger(sampleCount) || sampleCount < 1 || sampleCount >= photos.length) {
      throw new Error(
        `sampleCount (${sampleCount}) must be between 1 and ${photos.length - 1} to leave at least one held-out photo.`,
      );
    }

    const allSamples: CapabilityAuthoringSample[] = [];
    for (const photo of photos) {
      const base = photo.id.split('/').pop() ?? photo.id;
      const rawExpected = taskFile.expectedByFile?.[photo.id]
        ?? taskFile.expectedByFile?.[base]
        ?? taskFile.defaultExpected;
      if (!rawExpected) {
        throw new Error(`Missing expected answer for photo '${photo.id}' in task file.`);
      }
      const expected = await resolveExpectedForPhoto(taskFile.kind, rawExpected, photo, taskDir);
      allSamples.push(Object.freeze({ photo, expected }));
    }

    const samples = allSamples.slice(0, sampleCount);
    const heldOut = allSamples.slice(sampleCount);

    const maxAttempts = args.maxAttempts
      ?? taskFile.maxAttempts
      ?? Math.min(DEFAULT_CAPABILITY_AUTHORING_MAX_ATTEMPTS, candidates.length);

    const task: CapabilityAuthoringTask = {
      kind: taskFile.kind,
      sentence: taskFile.sentence,
      ...(taskFile.capabilityId !== undefined ? { capabilityId: taskFile.capabilityId } : {}),
      ...(taskFile.name !== undefined ? { name: taskFile.name } : {}),
      ...(taskFile.maskKind !== undefined ? { maskKind: taskFile.maskKind } : {}),
      ...(taskFile.regionBound !== undefined ? { regionBound: taskFile.regionBound } : {}),
      ...(taskFile.measurementSpec !== undefined ? { measurementSpec: taskFile.measurementSpec } : {}),
      ...(taskFile.useSetSummary !== undefined ? { useSetSummary: taskFile.useSetSummary } : {}),
      ...(taskFile.maskThresholds !== undefined ? { maskThresholds: taskFile.maskThresholds } : {}),
    };

    const limits: CapabilityAuthoringLimits = {
      maxAttempts,
      shareThumbnails: false,
      ...(taskFile.maxCodeBytes !== undefined ? { maxCodeBytes: taskFile.maxCodeBytes } : {}),
      ...(taskFile.maxMemoryBytes !== undefined ? { maxMemoryBytes: taskFile.maxMemoryBytes } : {}),
      ...(taskFile.maxFuel !== undefined ? { maxFuel: taskFile.maxFuel } : {}),
      ...(taskFile.maxMilliseconds !== undefined ? { maxMilliseconds: taskFile.maxMilliseconds } : {}),
    };

    const scriptedAuthor: CapabilityAuthorFn = async (req): Promise<CapabilityAuthorResponse> => {
      const idx = Math.min(req.attempt - 1, candidates.length - 1);
      const chosen = candidates[idx]!;
      return {
        source: chosen.source,
        ...(chosen.setReducerSource !== undefined ? { setReducerSource: chosen.setReducerSource } : {}),
      };
    };

    const authoring = await authorCapability({
      task,
      samples,
      heldOut,
      author: scriptedAuthor,
      limits,
      openSandbox: (def) => openNodeCapabilitySandbox(def),
      onAttempt: (rec) => {
        io.stdout(formatAttemptLine(rec, maxAttempts));
      },
    });

    await mkdir(dirname(resolvedOut), { recursive: true });
    const serialized = authoring.saved !== null
      ? `${serializeSavedCapability(authoring.saved)}\n`
      : `${JSON.stringify({
          status: authoring.status,
          source: authoring.source,
          ...(authoring.setReducerSource !== undefined ? { setReducerSource: authoring.setReducerSource } : {}),
          sourceDigest: authoring.sourceDigest,
          refusalReason: authoring.refusalReason,
          proof: authoring.proof,
          attempts: authoring.attempts,
        }, null, 2)}\n`;
    await writeFile(resolvedOut, serialized, 'utf8');
    io.stdout(`proof: ${resolvedOut}`);

    return {
      exitCode: authoring.status === 'proven' ? 0 : 1,
      proofPath: resolvedOut,
      authoring,
    };
  } catch (err) {
    io.stderr(err instanceof Error ? err.message : String(err));
    return { exitCode: 1, proofPath: null, authoring: null };
  }
}

const isDirectExecution = process.argv[1] !== undefined
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isDirectExecution) {
  runCapabilityAuthorCli(process.argv.slice(2))
    .then((res) => {
      process.exitCode = res.exitCode;
    })
    .catch((err) => {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 1;
    });
}
