/**
 * Offline command-line entrypoint for authoring and proving `project-capability-v1` programs over
 * a folder of photos using a scripted author read from a JSON file of candidate programs.
 *
 * Performs zero external network calls and reads zero provider keys. Directly decodable sRGB PNGs
 * and JPEGs decode in process. Profiled CMYK JPEGs use local Pillow/LittleCMS over pipes. RGB
 * LUT profiles lazily start a local headless Chromium decoder over a `127.0.0.1` loopback
 * HTTP listener (all non-loopback requests aborted) using a transient Chromium profile under the OS
 * temp directory that is closed and removed in `finally`, including when `--work` is supplied. Files
 * named explicitly on the command line (`--candidates`, `--task`) are the caller's own choice and
 * may live anywhere. Every file referenced from inside those files (photos and `referenceMaskPng`)
 * must resolve, after following links, strictly inside `--photos`. Photos are clustered
 * deterministically by exact content digest and 96 x 96 grayscale similarity (`>= 0.90`) so whole
 * families stay together on one side of the `samples`/`heldOut` split, then compiled with
 * `capabilityCompiler` and executed inside the Node `--permission` child-process sandbox
 * (`openNodeCapabilitySandbox`). This script creates no output directories at all: the parent folder
 * of `--out` must already exist as a real directory (not a symbolic link) outside `--photos`, and
 * the proof is written with atomic exclusive create (`O_CREAT | O_EXCL | O_NOFOLLOW`).
 *
 * Fail direction: missing/malformed CLI flags, symlinked inputs, reference masks outside `--photos`,
 * missing or symlinked output folders, output folders inside `--photos`, existing files or symlinks
 * at `--out`, undecodable photos, or unproven/refused authoring runs return exit code 1.
 *
 * Pointer: `src/lib/automation/generalImage/capability/capabilityAuthoring.ts` implements the
 * authoring loop; `scripts/catalogue/capabilityNodeSandbox.ts` supplies the OS-isolated sandbox.
 */
import { isPlainRecord } from '@/lib/automation/guards';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { lstat, open, readdir, readFile, realpath, stat, type FileHandle } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PNG } from 'pngjs';

import {
  parseProjectCapabilityAuthoringStatus,
  parseProjectCapabilityAuthoringTurnRequest,
  parseProjectCapabilityAuthoringTurnResult,
  PROJECT_CAPABILITY_AUTHORING,
  type ProjectCapabilityAuthoringSpend,
  type ProjectCapabilityAuthoringTurnRequest,
} from '@/lib/automation/generalImage/capabilityAuthoringProtocol';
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
  freezeCapabilityPhotoSplit,
  freezeCapabilityTask,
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
  type CapabilityMaskBoxTargetMode,
  type CapabilityMaskThresholds,
  type CapabilityThresholdPolicy,
} from '@/lib/automation/generalImage/capability/capabilityScoring';

import { openNodeCapabilitySandbox } from './catalogue/capabilityNodeSandbox';
import {
  BrowserColorDecoderUnavailableError,
  decodeSourceSrgb,
  startBrowserColorDecoder,
  type BrowserColorDecoder,
} from './marketplaceBatch/decode';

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
  readonly boxTargetMode?: CapabilityMaskBoxTargetMode;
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
  'Usage: capability-author --photos <dir> (--candidates <file.json> | --engine <pairing-uri> --confirm-share [--cap-micros <n>] [--share-thumbnails] [--origin <origin>]) --task <task.json> --out <proof.json> [--work <empty-dir>] [--sample-count <n>] [--max-attempts <n>]',
  '',
  'File boundary:',
  '  - Files named explicitly on the command line (--candidates, --task) are the caller\'s own choice and may live anywhere.',
  '  - Everything referenced from inside those files (such as referenceMaskPng or protectedMaskPng) must resolve strictly inside --photos.',
  '  - With --candidates: zero network calls, zero spend, deterministic scripted authoring.',
  '  - With --engine <pairing-uri>: connects ONLY to the paired local loopback worker, requires explicit --confirm-share, sends sample metadata (and <= 256 px sample thumbnails only when --share-thumbnails is passed), and never sends held-out photos or originals.',
  '  - This script creates no directories: the parent folder of --out must already exist as a real directory (not a symbolic link) outside --photos.',
  '  - The validated output directory is opened once and anchored by device+inode; the proof file is created by exclusive basename open (O_CREAT | O_EXCL | O_NOFOLLOW) and never overwrites an existing file or link.',
  '  - With --work <empty-dir>: the sandbox uses that existing empty real directory (outside --photos and distinct from --out\'s parent) and creates no sandbox directories.',
  '  - Without --work: the sandbox uses a temporary directory under the OS temp directory (created and removed by the sandbox).',
  '  - Directly decodable sRGB PNGs/JPEGs decode in-process with no sockets or browser processes.',
  '  - Profiled CMYK JPEGs use local Python 3 with Pillow and LittleCMS over pipes, with no temporary files.',
  '  - Other colour-managed fallback inputs lazily launch a local headless Chromium decoder using a 127.0.0.1 loopback HTTP listener (external requests aborted) and a transient Chromium profile under the OS temp directory (removed on teardown), including when --work is supplied.',
].join('\n');

export interface CapabilityAuthorCliIo {
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
}

export interface CapabilityAuthorCliResult {
  readonly exitCode: number;
  readonly proofPath: string | null;
  readonly authoring: CapabilityAuthoringResult | null;
  readonly spend?: ProjectCapabilityAuthoringSpend | null;
}

interface ParsedCliArgs {
  readonly photosDir: string;
  readonly candidatesPath?: string;
  readonly engineUri?: string;
  readonly confirmShare: boolean;
  readonly shareThumbnails: boolean;
  readonly capMicros?: number;
  readonly origin: string;
  readonly taskPath: string;
  readonly outPath: string;
  readonly workDir?: string;
  readonly maxAttempts?: number;
  readonly sampleCount?: number;
}

function isInsideDir(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`));
}

function isStrictlyInsideDir(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== '' && !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`);
}

export interface ValidatedOutputDirAnchor {
  readonly dirPath: string;
  readonly realOutDir: string;
  readonly dev: bigint;
  readonly ino: bigint;
  close(): Promise<void>;
}

const ANCHORED_WRITER_SCRIPT = [
  "'use strict';",
  "const fs = require('node:fs');",
  'const [fileName, expectedDevStr, expectedInoStr] = process.argv.slice(1);',
  "if (!fileName || fileName === '.' || fileName === '..' || fileName.includes('/') || fileName.includes('\\\\') || fileName.includes('\\0')) {",
  "  process.stderr.write('Invalid output basename.\\n');",
  '  process.exit(2);',
  '}',
  "const cwdStat = fs.statSync('.', { bigint: true });",
  'if (!cwdStat.isDirectory() || cwdStat.dev.toString() !== expectedDevStr || cwdStat.ino.toString() !== expectedInoStr) {',
  "  process.stderr.write('Output directory changed after validation (device/inode mismatch).\\n');",
  '  process.exit(3);',
  '}',
  'const chunks = [];',
  "process.stdin.on('data', (c) => chunks.push(c));",
  "process.stdin.on('end', () => {",
  '  const payload = Buffer.concat(chunks);',
  "  const noFollow = typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;",
  '  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | noFollow;',
  '  let fd = -1;',
  '  try {',
  '    fd = fs.openSync(fileName, flags, 0o600);',
  '    fs.writeFileSync(fd, payload);',
  '  } catch (err) {',
  '    process.stderr.write(`${err && err.message ? err.message : String(err)}\\n`);',
  '    process.exit(4);',
  '  } finally {',
  '    if (fd >= 0) fs.closeSync(fd);',
  '  }',
  '});',
].join('\n');

/**
 * Opens `outDirPath` once without following symlinks (`O_RDONLY | O_DIRECTORY | O_NOFOLLOW`),
 * verifies via `fstat` and `realpath` that it is an existing real directory outside `photosRoot`,
 * and keeps the descriptor open so its `(dev, ino)` identity remains pinned until `close()`.
 */
export async function openValidatedOutputDir(
  outDirPath: string,
  photosRoot: string,
): Promise<ValidatedOutputDirAnchor> {
  const noFollow = typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0;
  const dirFlag = typeof constants.O_DIRECTORY === 'number' ? constants.O_DIRECTORY : 0;
  let dirFh: FileHandle;
  try {
    dirFh = await open(outDirPath, constants.O_RDONLY | dirFlag | noFollow);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      throw new Error(`Output directory does not exist (this script creates no directories): ${outDirPath}`);
    }
    if (code === 'ELOOP' || code === 'ENOTDIR') {
      throw new Error(`Output directory must be an existing real directory (not a symbolic link): ${outDirPath}`);
    }
    throw error;
  }

  try {
    const fdStat = await dirFh.stat({ bigint: true });
    if (!fdStat.isDirectory()) {
      throw new Error(`Output directory must be an existing real directory (not a symbolic link): ${outDirPath}`);
    }
    const dirLstat = await lstat(outDirPath, { bigint: true });
    if (
      dirLstat.isSymbolicLink()
      || !dirLstat.isDirectory()
      || dirLstat.dev !== fdStat.dev
      || dirLstat.ino !== fdStat.ino
    ) {
      throw new Error(`Output directory must be an existing real directory (not a symbolic link): ${outDirPath}`);
    }
    const realOutDir = await realpath(outDirPath);
    if (isInsideDir(photosRoot, realOutDir)) {
      throw new Error('Output proof path must be outside the input photos directory.');
    }
    const realStat = await stat(realOutDir, { bigint: true });
    if (realStat.dev !== fdStat.dev || realStat.ino !== fdStat.ino) {
      throw new Error('Output directory identity changed during validation.');
    }
    let closed = false;
    return Object.freeze({
      dirPath: outDirPath,
      realOutDir,
      dev: fdStat.dev,
      ino: fdStat.ino,
      async close(): Promise<void> {
        if (closed) return;
        closed = true;
        await dirFh.close();
      },
    });
  } catch (error) {
    await dirFh.close();
    throw error;
  }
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

/**
 * Creates `fileName` exclusively inside the validated output directory anchored by `(anchor.dev, anchor.ino)`.
 * Spawns a small child process pinned to `anchor.realOutDir` that checks `statSync('.').dev/ino`
 * AFTER `chdir` and opens ONLY the bare relative basename with `O_CREAT | O_EXCL | O_NOFOLLOW`, so
 * renaming or symlink-swapping the parent directory after validation can never redirect the write.
 */
export async function writeExclusiveAnchoredProof(
  anchor: ValidatedOutputDirAnchor,
  fileName: string,
  content: string,
): Promise<void> {
  if (
    !fileName
    || fileName === '.'
    || fileName === '..'
    || fileName.includes('/')
    || fileName.includes('\\')
    || fileName.includes('\0')
  ) {
    throw new Error(`Invalid output proof filename: ${fileName}`);
  }

  await new Promise<void>((resolveWrite, rejectWrite) => {
    const child = spawn(
      process.execPath,
      ['-e', ANCHORED_WRITER_SCRIPT, fileName, anchor.dev.toString(), anchor.ino.toString()],
      {
        cwd: anchor.realOutDir,
        env: {},
        stdio: ['pipe', 'ignore', 'pipe'],
        windowsHide: true,
      },
    );
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 1024) stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      rejectWrite(err);
    });
    child.on('close', (code) => {
      if (code === 0) {
        resolveWrite();
      } else {
        rejectWrite(new Error(stderr.trim() || `Anchored proof write failed with exit code ${code ?? 'unknown'}.`));
      }
    });
    child.stdin.on('error', () => {
      // Child may exit early on device/inode mismatch before draining stdin; close handler reports the error.
    });
    child.stdin.end(content, 'utf8');
  });
}

/**
 * Validates a caller-supplied `--work` directory: must already exist as a real empty directory
 * (not a symlink), outside `photosRoot`, and distinct from the output proof directory.
 */
async function validateExistingEmptyWorkDir(
  workDirPath: string,
  photosRoot: string,
  outAnchor: ValidatedOutputDirAnchor,
): Promise<string> {
  let st;
  try {
    st = await lstat(workDirPath, { bigint: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`Work directory does not exist (this script creates no directories): ${workDirPath}`);
    }
    throw error;
  }
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error(`Work directory must be an existing real directory (not a symbolic link): ${workDirPath}`);
  }
  const realWorkDir = await realpath(workDirPath);
  if (isInsideDir(photosRoot, realWorkDir)) {
    throw new Error('Work directory must be outside the input photos directory.');
  }
  const realStat = await stat(realWorkDir, { bigint: true });
  if (realWorkDir === outAnchor.realOutDir || (realStat.dev === outAnchor.dev && realStat.ino === outAnchor.ino)) {
    throw new Error('Work directory must be distinct from the output proof directory.');
  }
  const entries = await readdir(realWorkDir);
  if (entries.length !== 0) {
    throw new Error(`Work directory must be empty: ${workDirPath}`);
  }
  return realWorkDir;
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
  let candidatesPath: string | undefined;
  let engineUri: string | undefined;
  let confirmShare = false;
  let shareThumbnails = false;
  let capMicros: number | undefined;
  let origin = 'http://127.0.0.1:5173';
  let taskPath = '';
  let outPath = '';
  let workDir: string | undefined;
  let maxAttempts: number | undefined;
  let sampleCount: number | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]!;
    if (flag === '--help' || flag === '-h') {
      throw new Error(CAPABILITY_AUTHOR_HELP);
    }
    if (flag === '--confirm-share') {
      confirmShare = true;
      continue;
    }
    if (flag === '--share-thumbnails') {
      shareThumbnails = true;
      continue;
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
    } else if (flag === '--engine') {
      engineUri = requireValue();
    } else if (flag === '--cap-micros') {
      const parsed = Number(requireValue());
      if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > PROJECT_CAPABILITY_AUTHORING.capMicros) {
        throw new Error(`--cap-micros must be an integer between 1 and ${PROJECT_CAPABILITY_AUTHORING.capMicros}.`);
      }
      capMicros = parsed;
    } else if (flag === '--origin') {
      origin = requireValue();
    } else if (flag === '--task') {
      taskPath = requireValue();
    } else if (flag === '--out') {
      outPath = requireValue();
    } else if (flag === '--work') {
      workDir = requireValue();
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

  if (!photosDir || !taskPath || !outPath || Boolean(candidatesPath) === Boolean(engineUri)) {
    throw new Error(CAPABILITY_AUTHOR_HELP);
  }
  if (engineUri && !confirmShare) {
    throw new Error('Using --engine requires explicit --confirm-share after reviewing the recipient and spending limit.');
  }
  if (!engineUri && (confirmShare || shareThumbnails || capMicros !== undefined)) {
    throw new Error('--confirm-share, --share-thumbnails, and --cap-micros apply only with --engine.');
  }
  return {
    photosDir,
    candidatesPath,
    engineUri,
    confirmShare,
    shareThumbnails,
    capMicros,
    origin,
    taskPath,
    outPath,
    workDir,
    maxAttempts,
    sampleCount,
  };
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
  let browserDecoderPromise: Promise<BrowserColorDecoder> | undefined;
  try {
    for (const rel of relPaths) {
      const target = await realpath(join(root, rel));
      if (!isStrictlyInsideDir(root, target)) {
        throw new Error(`Refusing photo resolving outside photos directory: ${rel}`);
      }
      const raw = await readFile(target);
      const bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
      let decoded;
      try {
        decoded = await decodeSourceSrgb(bytes, () => (browserDecoderPromise ??= startBrowserColorDecoder()));
      } catch (err) {
        if (err instanceof BrowserColorDecoderUnavailableError) {
          throw new Error(
            `Failed to decode photo '${rel}': colour-managed sRGB browser decoder is unavailable (${err.message}).`,
          );
        }
        throw err;
      }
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
  } finally {
    if (browserDecoderPromise) {
      try {
        const decoder = await browserDecoderPromise;
        await decoder.close();
      } catch {
        // Best-effort close if browser decoder startup failed or already closed.
      }
    }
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

function parseLoopbackEnginePairing(value: string): Readonly<{ origin: string; token: string }> | null {
  try {
    const url = new URL(value.trim());
    const port = Number(url.port);
    if (
      url.protocol !== 'http:'
      || url.hostname !== '127.0.0.1'
      || !Number.isSafeInteger(port)
      || port < 1
      || port > 65535
      || url.pathname !== '/'
      || url.search
      || url.username
      || url.password
      || !/^#[a-f0-9]{64}$/.test(url.hash)
    ) {
      return null;
    }
    return { origin: url.origin, token: url.hash.slice(1) };
  } catch {
    return null;
  }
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

  let outAnchor: ValidatedOutputDirAnchor | null = null;
  try {
    const photosRoot = await realpath(args.photosDir);
    const absoluteOut = resolve(args.outPath);
    const outFileName = basename(absoluteOut);
    if (!outFileName || outFileName === '.' || outFileName === '..') {
      throw new Error(`Invalid output proof filename: ${args.outPath}`);
    }
    const outDirPath = dirname(absoluteOut);
    // Open the output directory once, pin its device+inode, and verify it is a real directory outside --photos.
    outAnchor = await openValidatedOutputDir(outDirPath, photosRoot);
    await assertPathDoesNotExist(join(outAnchor.realOutDir, outFileName));

    const sandboxWorkDir = args.workDir !== undefined
      ? await validateExistingEmptyWorkDir(args.workDir, photosRoot, outAnchor)
      : undefined;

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
      args.candidatesPath ? loadScriptedCandidates(args.candidatesPath) : Promise.resolve(null),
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
      ?? (candidates !== null
        ? Math.min(DEFAULT_CAPABILITY_AUTHORING_MAX_ATTEMPTS, candidates.length)
        : PROJECT_CAPABILITY_AUTHORING.calls);
    if (args.engineUri && maxAttempts > PROJECT_CAPABILITY_AUTHORING.calls) {
      throw new Error(`--max-attempts with --engine cannot exceed ${PROJECT_CAPABILITY_AUTHORING.calls}.`);
    }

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
      ...(taskFile.boxTargetMode !== undefined ? { boxTargetMode: taskFile.boxTargetMode } : {}),
      ...(taskFile.measurementSpec !== undefined ? { measurementSpec: taskFile.measurementSpec } : {}),
      ...(taskFile.useSetSummary !== undefined ? { useSetSummary: taskFile.useSetSummary } : {}),
      ...(taskFile.maskThresholds !== undefined ? { maskThresholds: taskFile.maskThresholds } : {}),
      ...(taskFile.thresholdPolicy !== undefined ? { thresholdPolicy: taskFile.thresholdPolicy } : {}),
      ...(Object.keys(taskLimits).length > 0 ? { limits: taskLimits } : {}),
    };

    const limits: CapabilityAuthoringLimits = {
      maxAttempts,
      shareThumbnails: Boolean(args.engineUri && args.shareThumbnails),
      ...taskLimits,
    };

    let lastSpend: ProjectCapabilityAuthoringSpend | null = null;
    let authorFn: CapabilityAuthorFn;

    if (args.engineUri) {
      const pairing = parseLoopbackEnginePairing(args.engineUri);
      if (!pairing) {
        throw new Error('Invalid --engine pairing URI (must be a local loopback worker pairing address).');
      }
      const frozenTask = freezeCapabilityTask(task, { requireSentence: true, runtimeLimits: limits });
      if (!frozenTask.ok) {
        throw new Error(`Task cannot be authored: ${frozenTask.reason}`);
      }
      const frozenSplit = freezeCapabilityPhotoSplit(samples, heldOut, frozenTask.task);
      if (!frozenSplit.ok) {
        throw new Error(`Photo split cannot be authored: ${frozenSplit.reason}`);
      }
      const workerUrl = `${pairing.origin}/v1/${PROJECT_CAPABILITY_AUTHORING.path}`;
      const baseHeaders = {
        Origin: args.origin,
        Authorization: `Bearer ${pairing.token}`,
      };
      const statusResponse = await fetch(workerUrl, { method: 'GET', headers: baseHeaders, redirect: 'error' });
      if (!statusResponse.ok) {
        throw new Error(`Local image engine refused capability authoring status (HTTP ${statusResponse.status}).`);
      }
      const status = parseProjectCapabilityAuthoringStatus(await statusResponse.json());
      if (!status || !status.ready || !status.recipient) {
        throw new Error('Local image engine is not ready for capability authoring.');
      }
      const runId = randomUUID();
      const capMicros = args.capMicros ?? PROJECT_CAPABILITY_AUTHORING.capMicros;
      const recipient = status.recipient;
      const taskDigest = frozenSplit.split.taskDigest;
      let stopped = false;

      authorFn = async (req): Promise<CapabilityAuthorResponse> => {
        if (stopped) {
          throw new Error('Capability authoring stopped by worker limit or failure.');
        }
        const sampleThumbnails = args.shareThumbnails && req.sampleThumbnails
          ? req.sampleThumbnails.map((thumb) => {
              const png = new PNG({ width: thumb.width, height: thumb.height });
              png.data.set(thumb.rgba);
              const bytes = PNG.sync.write(png);
              return {
                photoId: thumb.photoId,
                width: thumb.width,
                height: thumb.height,
                dataUrl: `data:image/png;base64,${bytes.toString('base64')}`,
              };
            })
          : undefined;
        const turnPayload: ProjectCapabilityAuthoringTurnRequest = {
          version: PROJECT_CAPABILITY_AUTHORING.version,
          runId,
          taskDigest,
          attempt: req.attempt,
          maxAttempts: req.maxAttempts,
          recipient,
          capMicros,
          confirmed: true,
          shareThumbnails: args.shareThumbnails,
          languageVersion: req.languageVersion,
          stdRevision: req.stdRevision,
          languageReference: req.languageReference,
          task: req.task,
          samples: req.samples,
          ...(sampleThumbnails !== undefined ? { sampleThumbnails } : {}),
          previousAttempt: req.previousAttempt,
        };
        const checked = parseProjectCapabilityAuthoringTurnRequest(turnPayload);
        if (!checked) {
          stopped = true;
          throw new Error('Refusing to send invalid capability authoring turn request.');
        }
        const response = await fetch(workerUrl, {
          method: 'POST',
          headers: { ...baseHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify(checked),
          redirect: 'error',
        });
        if (!response.ok) {
          stopped = true;
          throw new Error(`Local image engine refused capability turn (HTTP ${response.status}).`);
        }
        const parsedResult = parseProjectCapabilityAuthoringTurnResult(await response.json());
        if (!parsedResult) {
          stopped = true;
          throw new Error('Local image engine returned an invalid capability turn result.');
        }
        lastSpend = parsedResult.spend;
        if (parsedResult.status !== 'proposed') {
          if (parsedResult.status !== 'proposal-rejected') {
            stopped = true;
          }
          throw new Error(`Capability turn refused: ${parsedResult.status}`);
        }
        return {
          source: parsedResult.source,
          ...(parsedResult.setReducerSource !== undefined ? { setReducerSource: parsedResult.setReducerSource } : {}),
        };
      };
    } else {
      authorFn = async (req): Promise<CapabilityAuthorResponse> => {
        const idx = Math.min(req.attempt - 1, candidates!.length - 1);
        const chosen = candidates![idx]!;
        return {
          source: chosen.source,
          ...(chosen.setReducerSource !== undefined ? { setReducerSource: chosen.setReducerSource } : {}),
        };
      };
    }

    const authoring = await authorCapability({
      task,
      samples,
      heldOut,
      author: authorFn,
      limits,
      openSandbox: (def) => openNodeCapabilitySandbox(def, sandboxWorkDir !== undefined ? { workDir: sandboxWorkDir } : undefined),
      onAttempt: (rec) => {
        io.stdout(formatAttemptLine(rec, maxAttempts));
      },
    });
    // Assigned inside the author callback, which control-flow narrowing cannot see.
    const settledSpend = lastSpend as ProjectCapabilityAuthoringSpend | null;
    if (settledSpend) {
      io.stdout(`spend: calls=${settledSpend.calls} actualMicros=${settledSpend.actualMicros} unsettledMicros=${settledSpend.unsettledMicros}`);
    }

    // Reject if the output parent was replaced by a symlink, then perform the device+inode-anchored
    // exclusive basename write inside the validated directory.
    const currentOutDirLstat = await lstat(outDirPath, { bigint: true });
    if (
      currentOutDirLstat.isSymbolicLink()
      || !currentOutDirLstat.isDirectory()
      || currentOutDirLstat.dev !== outAnchor.dev
      || currentOutDirLstat.ino !== outAnchor.ino
    ) {
      throw new Error('Output directory changed after validation.');
    }

    const finalOutPath = join(outAnchor.realOutDir, outFileName);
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
    await writeExclusiveAnchoredProof(outAnchor, outFileName, serialized);
    io.stdout(`proof: ${finalOutPath}`);

    return {
      exitCode: authoring.status === 'proven' ? 0 : 1,
      proofPath: finalOutPath,
      authoring,
      spend: lastSpend,
    };
  } catch (err) {
    io.stderr(err instanceof Error ? err.message : String(err));
    return { exitCode: 1, proofPath: null, authoring: null };
  } finally {
    if (outAnchor) {
      try {
        await outAnchor.close();
      } catch {
        // Best-effort close on teardown.
      }
    }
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
