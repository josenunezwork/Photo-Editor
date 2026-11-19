/**
 * Offline command-line entrypoint for authoring and proving `project-capability-v1` programs over
 * a folder of photos using a scripted author read from a JSON file of candidate programs.
 *
 * Performs zero network calls and reads zero provider keys. Files named explicitly on the command
 * line (`--candidates`, `--task`) are the caller's own choice and may live anywhere. Every file
 * referenced from inside those files (photos and `referenceMaskPng`) must resolve, after following
 * links, strictly inside `--photos`. Photos are clustered deterministically by exact content digest
 * and 96 x 96 grayscale similarity (`>= 0.90`) so whole families stay together on one side of the
 * `samples`/`heldOut` split, then compiled with `capabilityCompiler` and executed inside the Node
 * `--permission` child-process sandbox (`openNodeCapabilitySandbox`). This script creates no
 * directories at all: the parent folder of `--out` must already exist as a real directory (not a
 * symbolic link) outside `--photos`, and the proof is written with atomic exclusive create
 * (`O_CREAT | O_EXCL | O_NOFOLLOW`).
 *
 * Fail direction: missing/malformed CLI flags, symlinked inputs, reference masks outside `--photos`,
 * missing or symlinked output folders, output folders inside `--photos`, existing files or symlinks
 * at `--out`, undecodable photos, or unproven/refused authoring runs return exit code 1.
 *
 * Pointer: `src/lib/automation/generalImage/capability/capabilityAuthoring.ts` implements the
 * authoring loop; `scripts/catalogue/capabilityNodeSandbox.ts` supplies the OS-isolated sandbox.
 */
import { constants } from 'node:fs';
import { lstat, open, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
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
  computeCapabilityPhotoDigest,
  serializeSavedCapability,
  type CapabilityNamedPhoto,
  type CapabilityTaskKind,
} from '@/lib/automation/generalImage/capability/capabilityProof';
import type {
  CapabilityMeasurementSpec,
  CapabilityRegionBound,
} from '@/lib/automation/generalImage/capability/capabilityProtocol';
import {
  CAPABILITY_MIN_HELD_OUT_PHOTOS,
  classifyExpectedPolarity,
  splitItemsByFamily,
  type CapabilityExpectedAnswer,
  type CapabilityMaskBox,
  type CapabilityMaskThresholds,
  type CapabilityThresholdPolicy,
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
  readonly protectedMaskPng?: string;
  readonly protectedBoxes?: readonly CapabilityMaskBox[];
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
  readonly maskMustStayNearCover?: boolean;
  readonly negativesMustBeEmpty?: boolean;
  readonly measurementSpec?: CapabilityMeasurementSpec;
  readonly useSetSummary?: boolean;
  readonly maskThresholds?: Partial<CapabilityMaskThresholds>;
  readonly thresholdPolicy?: CapabilityThresholdPolicy;
  readonly sampleCount?: number;
  readonly maxAttempts?: number;
  readonly maxCodeBytes?: number;
  readonly maxMemoryBytes?: number;
  readonly maxFuel?: number;
  readonly maxMilliseconds?: number;
  readonly expectedByFile?: Readonly<Record<string, RawExpectedSpec>>;
  readonly defaultExpected?: RawExpectedSpec;
}

export const CAPABILITY_AUTHOR_HELP = [
  'Usage: capability-author --photos <dir> --candidates <file.json> --task <task.json> --out <proof.json> [--sample-count <n>] [--max-attempts <n>]',
  '',
  'File boundary:',
  '  - Files named explicitly on the command line (--candidates, --task) are the caller\'s own choice and may live anywhere.',
  '  - Everything referenced from inside those files (such as referenceMaskPng) must resolve strictly inside --photos.',
  '  - This script creates no directories: the parent folder of --out must already exist as a real directory (not a symbolic link) outside --photos.',
  '  - The proof file at --out is created exclusively (O_CREAT | O_EXCL | O_NOFOLLOW) and never overwrites an existing file or link.',
].join('\n');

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

function isStrictlyInsideDir(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== '' && !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`);
}

/**
 * Verifies that `outDirPath` already exists as a real directory (not a symbolic link) and that
 * its canonical path resolves outside `photosRoot`. Never creates any directory.
 */
async function verifyExistingRealOutputDir(outDirPath: string, photosRoot: string): Promise<string> {
  let dirLstat;
  try {
    dirLstat = await lstat(outDirPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`Output directory does not exist (this script creates no directories): ${outDirPath}`);
    }
    throw error;
  }
  if (dirLstat.isSymbolicLink() || !dirLstat.isDirectory()) {
    throw new Error(`Output directory must be an existing real directory (not a symbolic link): ${outDirPath}`);
  }
  const realOutDir = await realpath(outDirPath);
  if (isInsideDir(photosRoot, realOutDir)) {
    throw new Error('Output proof path must be outside the input photos directory.');
  }
  return realOutDir;
}

async function assertPathDoesNotExist(targetPath: string): Promise<void> {
  try {
    await lstat(targetPath);
    throw new Error(`Refusing to overwrite existing output path: ${targetPath}`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
}

async function writeExclusiveFile(targetPath: string, content: string): Promise<void> {
  const noFollow = typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0;
  const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noFollow;
  const fh = await open(targetPath, flags, 0o600);
  try {
    await fh.writeFile(content, 'utf8');
  } finally {
    await fh.close();
  }
}

/**
 * Resolves a reference mask PNG path strictly inside `photosRoot` (following links before checking
 * containment). Rejects absolute paths, parent traversals, and symlinks pointing outside `photosRoot`.
 */
async function resolveAuthorizedReferenceMaskPath(
  rawSpecPath: string,
  photosRoot: string,
): Promise<string> {
  if (typeof rawSpecPath !== 'string' || rawSpecPath.trim().length === 0 || isAbsolute(rawSpecPath)) {
    throw new Error(`Refusing reference mask path outside input folder: '${rawSpecPath}'.`);
  }

  const lexical = resolve(photosRoot, rawSpecPath);
  if (!isStrictlyInsideDir(photosRoot, lexical)) {
    throw new Error(`Refusing reference mask path escaping input folder: '${rawSpecPath}'.`);
  }

  let resolvedReal: string;
  try {
    resolvedReal = await realpath(lexical);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`Reference mask file not found inside input folder: '${rawSpecPath}'.`);
    }
    throw error;
  }

  if (!isStrictlyInsideDir(photosRoot, resolvedReal)) {
    throw new Error(`Refusing reference mask path resolving outside input folder: '${rawSpecPath}'.`);
  }
  const st = await stat(resolvedReal);
  if (!st.isFile()) {
    throw new Error(`Reference mask path is not a regular file: '${rawSpecPath}'.`);
  }
  return resolvedReal;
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
    if (flag === '--help' || flag === '-h') {
      throw new Error(CAPABILITY_AUTHOR_HELP);
    }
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
    throw new Error(CAPABILITY_AUTHOR_HELP);
  }
  return { photosDir, candidatesPath, taskPath, outPath, maxAttempts, sampleCount };
}

/** Loads all PNG/JPEG photos under `photosDir` in deterministic sorted relative path order. */
export async function loadSortedPhotosFromDirectory(
  photosDir: string,
  excludedRealPaths?: ReadonlySet<string>,
): Promise<readonly CapabilityNamedPhoto[]> {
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
      const realFull = await realpath(full);
      if (!isStrictlyInsideDir(root, realFull)) {
        throw new Error(`Refusing entry resolving outside photos directory: ${entry.name}`);
      }
      if (entry.isDirectory()) {
        await walk(realFull);
      } else if (entry.isFile() && /\.(png|jpe?g)$/iu.test(extname(entry.name))) {
        if (excludedRealPaths?.has(realFull)) continue;
        relPaths.push(relative(root, realFull).split(sep).join('/'));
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
    const target = await realpath(join(root, rel));
    if (!isStrictlyInsideDir(root, target)) {
      throw new Error(`Refusing photo resolving outside photos directory: ${rel}`);
    }
    const raw = await readFile(target);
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

/** Reads scripted candidate programs from the CLI-named JSON file (`{ candidates: [...] }` or `[...]`). */
export async function loadScriptedCandidates(candidatesPath: string): Promise<readonly ScriptedCandidateProgram[]> {
  const resolved = await realpath(candidatesPath);
  const st = await stat(resolved);
  if (!st.isFile()) {
    throw new Error('Candidates path must be a regular file.');
  }
  const rawText = await readFile(resolved, 'utf8');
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
  photosRoot: string,
): Promise<CapabilityExpectedAnswer> {
  if (kind === 'mask') {
    const spec = raw as RawMaskExpectedSpec;
    let referenceMask: Uint8Array | undefined;
    if (spec.referenceMaskPng !== undefined) {
      const maskPath = await resolveAuthorizedReferenceMaskPath(spec.referenceMaskPng, photosRoot);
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
    let protectedMask: Uint8Array | undefined;
    if (spec.protectedMaskPng !== undefined) {
      const protPath = await resolveAuthorizedReferenceMaskPath(spec.protectedMaskPng, photosRoot);
      const pngBytes = await readFile(protPath);
      const png = PNG.sync.read(pngBytes);
      if (png.width !== photo.width || png.height !== photo.height) {
        throw new Error(`Protected mask '${spec.protectedMaskPng}' dimensions do not match '${photo.id}'.`);
      }
      const mask = new Uint8Array(photo.width * photo.height);
      for (let i = 0; i < mask.length; i += 1) {
        mask[i] = png.data[i * 4]! > 127 ? 255 : 0;
      }
      protectedMask = mask;
    }
    return Object.freeze({
      kind: 'mask',
      ...(referenceMask !== undefined ? { referenceMask } : {}),
      ...(spec.mustCoverBoxes !== undefined ? { mustCoverBoxes: spec.mustCoverBoxes } : {}),
      ...(spec.mustStayClearBoxes !== undefined ? { mustStayClearBoxes: spec.mustStayClearBoxes } : {}),
      ...(protectedMask !== undefined ? { protectedMask } : {}),
      ...(spec.protectedBoxes !== undefined ? { protectedBoxes: spec.protectedBoxes } : {}),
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

async function collectAuthorizedReferenceMaskPaths(
  taskFile: CapabilityAuthorCliTaskFile,
  photosRoot: string,
): Promise<ReadonlySet<string>> {
  const realPaths = new Set<string>();
  if (taskFile.kind !== 'mask') return realPaths;
  const specs: RawExpectedSpec[] = [];
  if (taskFile.defaultExpected) specs.push(taskFile.defaultExpected);
  if (taskFile.expectedByFile) {
    for (const value of Object.values(taskFile.expectedByFile)) {
      specs.push(value);
    }
  }
  for (const spec of specs) {
    const maskSpec = spec as RawMaskExpectedSpec;
    if (maskSpec.referenceMaskPng !== undefined) {
      const authorized = await resolveAuthorizedReferenceMaskPath(maskSpec.referenceMaskPng, photosRoot);
      realPaths.add(authorized);
    }
    if (maskSpec.protectedMaskPng !== undefined) {
      const authorized = await resolveAuthorizedReferenceMaskPath(maskSpec.protectedMaskPng, photosRoot);
      realPaths.add(authorized);
    }
  }
  return realPaths;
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
    const absoluteOut = resolve(args.outPath);
    const outFileName = basename(absoluteOut);
    if (!outFileName || outFileName === '.' || outFileName === '..') {
      throw new Error(`Invalid output proof filename: ${args.outPath}`);
    }
    const outDirPath = dirname(absoluteOut);
    // Output folder must already exist as a real directory (not a symlink) outside --photos; never mkdir.
    const verifiedOutDir = await verifyExistingRealOutputDir(outDirPath, photosRoot);
    await assertPathDoesNotExist(join(verifiedOutDir, outFileName));

    // --task and --candidates are named explicitly on the command line and may live anywhere.
    const taskPath = await realpath(args.taskPath);
    const taskStat = await stat(taskPath);
    if (!taskStat.isFile()) {
      throw new Error('Task path must be a regular file.');
    }
    const taskFile = JSON.parse(await readFile(taskPath, 'utf8')) as CapabilityAuthorCliTaskFile;
    if (!isPlainRecord(taskFile) || typeof taskFile.kind !== 'string' || typeof taskFile.sentence !== 'string') {
      throw new Error('Task file must specify kind and sentence.');
    }

    const authorizedMaskPaths = await collectAuthorizedReferenceMaskPaths(taskFile, photosRoot);

    const [photos, candidates] = await Promise.all([
      loadSortedPhotosFromDirectory(photosRoot, authorizedMaskPaths),
      loadScriptedCandidates(args.candidatesPath),
    ]);

    const targetSampleCount = args.sampleCount
      ?? taskFile.sampleCount
      ?? Math.max(1, Math.min(photos.length - CAPABILITY_MIN_HELD_OUT_PHOTOS, Math.floor(photos.length / 2)));
    if (!Number.isSafeInteger(targetSampleCount) || targetSampleCount < 1 || targetSampleCount >= photos.length) {
      throw new Error(
        `sampleCount (${targetSampleCount}) must be between 1 and ${photos.length - 1} to leave held-out photos.`,
      );
    }

    const allEntries: Array<CapabilityAuthoringSample & { readonly photoDigest: string }> = [];
    for (const photo of photos) {
      const base = photo.id.split('/').pop() ?? photo.id;
      const rawExpected = taskFile.expectedByFile?.[photo.id]
        ?? taskFile.expectedByFile?.[base]
        ?? taskFile.defaultExpected;
      if (!rawExpected) {
        throw new Error(`Missing expected answer for photo '${photo.id}' in task file.`);
      }
      const expected = await resolveExpectedForPhoto(taskFile.kind, rawExpected, photo, photosRoot);
      allEntries.push(Object.freeze({
        photo,
        expected,
        photoDigest: computeCapabilityPhotoDigest(photo),
      }));
    }

    // Split deterministically by similarity family so whole families stay on one side of the split.
    const split = splitItemsByFamily(allEntries, {
      targetSampleCount,
      minHeldOut: CAPABILITY_MIN_HELD_OUT_PHOTOS,
      classifyPolarity: (item) => classifyExpectedPolarity(item.expected),
    });
    const samples: readonly CapabilityAuthoringSample[] = split.samples.map((e) => Object.freeze({
      photo: e.photo,
      expected: e.expected,
    }));
    const heldOut: readonly CapabilityAuthoringSample[] = split.heldOut.map((e) => Object.freeze({
      photo: e.photo,
      expected: e.expected,
    }));

    const maxAttempts = args.maxAttempts
      ?? taskFile.maxAttempts
      ?? Math.min(DEFAULT_CAPABILITY_AUTHORING_MAX_ATTEMPTS, candidates.length);

    const taskLimits = {
      ...(taskFile.maxCodeBytes !== undefined ? { maxCodeBytes: taskFile.maxCodeBytes } : {}),
      ...(taskFile.maxMemoryBytes !== undefined ? { maxMemoryBytes: taskFile.maxMemoryBytes } : {}),
      ...(taskFile.maxFuel !== undefined ? { maxFuel: taskFile.maxFuel } : {}),
      ...(taskFile.maxMilliseconds !== undefined ? { maxMilliseconds: taskFile.maxMilliseconds } : {}),
    };

    const task: CapabilityAuthoringTask = {
      kind: taskFile.kind,
      sentence: taskFile.sentence,
      ...(taskFile.capabilityId !== undefined ? { capabilityId: taskFile.capabilityId } : {}),
      ...(taskFile.name !== undefined ? { name: taskFile.name } : {}),
      ...(taskFile.maskKind !== undefined ? { maskKind: taskFile.maskKind } : {}),
      ...(taskFile.regionBound !== undefined ? { regionBound: taskFile.regionBound } : {}),
      ...(taskFile.maskMustStayNearCover !== undefined ? { maskMustStayNearCover: taskFile.maskMustStayNearCover } : {}),
      ...(taskFile.negativesMustBeEmpty !== undefined ? { negativesMustBeEmpty: taskFile.negativesMustBeEmpty } : {}),
      ...(taskFile.measurementSpec !== undefined ? { measurementSpec: taskFile.measurementSpec } : {}),
      ...(taskFile.useSetSummary !== undefined ? { useSetSummary: taskFile.useSetSummary } : {}),
      ...(taskFile.maskThresholds !== undefined ? { maskThresholds: taskFile.maskThresholds } : {}),
      ...(taskFile.thresholdPolicy !== undefined ? { thresholdPolicy: taskFile.thresholdPolicy } : {}),
      ...(Object.keys(taskLimits).length > 0 ? { limits: taskLimits } : {}),
    };

    const limits: CapabilityAuthoringLimits = {
      maxAttempts,
      shareThumbnails: false,
      ...taskLimits,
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

    // Re-verify the output directory right before exclusive creation (never creates directories).
    const realOutDir = await verifyExistingRealOutputDir(outDirPath, photosRoot);
    const finalOutPath = join(realOutDir, outFileName);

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
    await writeExclusiveFile(finalOutPath, serialized);
    io.stdout(`proof: ${finalOutPath}`);

    return {
      exitCode: authoring.status === 'proven' ? 0 : 1,
      proofPath: finalOutPath,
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
