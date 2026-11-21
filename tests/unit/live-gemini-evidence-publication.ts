import { createHash } from 'node:crypto';
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';

type NodeFsPromises = typeof import('node:fs/promises');
type LiveEvidenceStats = Awaited<ReturnType<NodeFsPromises['lstat']>>;

export type LiveEvidenceFileSystem = Pick<
  NodeFsPromises,
  | 'lstat'
  | 'mkdir'
  | 'mkdtemp'
  | 'readFile'
  | 'readdir'
  | 'realpath'
  | 'rename'
  | 'rm'
  | 'writeFile'
>;
export type LiveEvidenceScenario =
  | 'opacity-42'
  | 'flip-horizontal'
  | 'gaussian-blur-2';
export type LiveEvidenceFrame = Readonly<{
  bytes: Buffer;
  fileName: string;
}>;
export type LiveEvidenceCaptureSummary = Readonly<{
  companionTurnPosts: 1;
  proof: string;
  receiptScore: Readonly<{
    clean: boolean;
    mutationAuthority: number;
    mutationCount: number;
    visualCount: number;
  }>;
  testTitle: string;
  upstreamGeminiDispatches: number;
}>;

export const nodeLiveEvidenceFileSystem: LiveEvidenceFileSystem = Object.freeze({
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
});

const DEFAULT_LIVE_EVIDENCE_ROOT = resolve('docs/evidence/live-gemini');
const LIVE_EVIDENCE_FRAME_WIDTH = 1_440;
const LIVE_EVIDENCE_FRAME_HEIGHT = 900;
const LIVE_EVIDENCE_FRAME_MAX_BYTES = 500_000;
const LIVE_EVIDENCE_SCENARIO_SUMMARIES = Object.freeze({
  'flip-horizontal': Object.freeze({
    proof: 'row-local-pixel-mirror-revision-1-to-2-history-0-to-1',
    testTitle: 'live Gemini flips the active raster layer horizontally with one checked revision',
  }),
  'gaussian-blur-2': Object.freeze({
    proof: 'gaussian-blur-2x2-revision-1-to-2-history-0-to-1-undo-redo',
    testTitle: 'live Gemini adds the exact non-destructive Gaussian Blur effect with a reviewed local mutation',
  }),
  'opacity-42': Object.freeze({
    proof: 'opacity-0.42-revision-1-to-2-history-0-to-1',
    testTitle: 'live Gemini applies the exact active-layer opacity request with a reviewed local mutation',
  }),
} satisfies Readonly<Record<LiveEvidenceScenario, Readonly<{
  proof: string;
  testTitle: string;
}>>>);

function isLiveEvidenceScenario(value: unknown): value is LiveEvidenceScenario {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(LIVE_EVIDENCE_SCENARIO_SUMMARIES, value)
  );
}

function readJpegDimensions(bytes: Buffer): Readonly<{
  height: number;
  width: number;
}> | null {
  if (
    bytes.length < 24 ||
    bytes[0] !== 0xff ||
    bytes[1] !== 0xd8 ||
    bytes[bytes.length - 2] !== 0xff ||
    bytes[bytes.length - 1] !== 0xd9
  ) {
    return null;
  }
  const startOfFrameMarkers = new Set([
    0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7,
    0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
  ]);
  let offset = 2;
  let dimensions: Readonly<{ height: number; width: number }> | null = null;
  let sawScan = false;
  while (offset < bytes.length - 2) {
    if (bytes[offset] !== 0xff) return null;
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset];
    offset += 1;
    if (marker === undefined || marker === 0x00 || marker === 0xd8) return null;
    if (marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length - 2) return null;
    const segmentLength = bytes.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > bytes.length - 2) return null;
    if (startOfFrameMarkers.has(marker)) {
      const componentCount = bytes[offset + 7];
      if (
        marker !== 0xc0 ||
        bytes[offset + 2] !== 8 ||
        componentCount !== 3 ||
        segmentLength !== 8 + componentCount * 3
      ) {
        return null;
      }
      dimensions = Object.freeze({
        height: bytes.readUInt16BE(offset + 3),
        width: bytes.readUInt16BE(offset + 5),
      });
    }
    if (marker === 0xda) {
      const componentCount = bytes[offset + 2];
      sawScan =
        componentCount === 3 &&
        segmentLength === 6 + componentCount * 2 &&
        offset + segmentLength < bytes.length - 2;
      break;
    }
    offset += segmentLength;
  }
  return sawScan ? dimensions : null;
}

function snapshotLiveEvidenceFrames(
  scenario: LiveEvidenceScenario,
  frames: readonly LiveEvidenceFrame[],
): readonly LiveEvidenceFrame[] {
  const expected = [...expectedLiveEvidenceFileNames(scenario)].sort();
  const snapshots = frames.map((frame) => {
    const fileName = frame?.fileName;
    const sourceBytes = frame?.bytes;
    if (!frame || typeof fileName !== 'string' || !Buffer.isBuffer(sourceBytes)) {
      throw new Error(`Live evidence for ${scenario} contains an invalid frame.`);
    }
    if (sourceBytes.length > LIVE_EVIDENCE_FRAME_MAX_BYTES) {
      throw new Error(
        `Live evidence frame ${fileName} must be a ${LIVE_EVIDENCE_FRAME_WIDTH.toString()} × ${LIVE_EVIDENCE_FRAME_HEIGHT.toString()} structurally valid Playwright JPEG no larger than ${LIVE_EVIDENCE_FRAME_MAX_BYTES.toString()} bytes.`,
      );
    }
    const bytes = Buffer.from(sourceBytes);
    const dimensions = readJpegDimensions(bytes);
    if (
      dimensions?.width !== LIVE_EVIDENCE_FRAME_WIDTH ||
      dimensions.height !== LIVE_EVIDENCE_FRAME_HEIGHT
    ) {
      throw new Error(
        `Live evidence frame ${fileName} must be a ${LIVE_EVIDENCE_FRAME_WIDTH.toString()} × ${LIVE_EVIDENCE_FRAME_HEIGHT.toString()} structurally valid Playwright JPEG no larger than ${LIVE_EVIDENCE_FRAME_MAX_BYTES.toString()} bytes.`,
      );
    }
    return Object.freeze({ bytes, fileName });
  });
  const actual = snapshots.map((frame) => frame.fileName).sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `Live evidence for ${scenario} must contain exactly four reviewed frames.`,
    );
  }
  return Object.freeze(snapshots);
}

function snapshotLiveEvidenceSummary(
  scenario: LiveEvidenceScenario,
  summary: LiveEvidenceCaptureSummary,
): LiveEvidenceCaptureSummary {
  const expected = LIVE_EVIDENCE_SCENARIO_SUMMARIES[scenario];
  if (!summary) {
    throw new Error(`Live evidence summary for ${scenario} is out of policy.`);
  }
  const companionTurnPosts = summary.companionTurnPosts;
  const proof = summary.proof;
  const receiptScore = summary.receiptScore;
  const clean = receiptScore?.clean;
  const mutationAuthority = receiptScore?.mutationAuthority;
  const mutationCount = receiptScore?.mutationCount;
  const visualCount = receiptScore?.visualCount;
  const testTitle = summary.testTitle;
  const upstreamGeminiDispatches = summary.upstreamGeminiDispatches;
  if (
    companionTurnPosts !== 1 ||
    !Number.isSafeInteger(upstreamGeminiDispatches) ||
    upstreamGeminiDispatches < 1 ||
    upstreamGeminiDispatches > 2 ||
    proof !== expected.proof ||
    testTitle !== expected.testTitle ||
    !receiptScore ||
    clean !== true ||
    mutationAuthority !== 1 ||
    mutationCount !== 1 ||
    visualCount !== 2
  ) {
    throw new Error(`Live evidence summary for ${scenario} is out of policy.`);
  }
  return Object.freeze({
    companionTurnPosts: 1,
    proof: expected.proof,
    receiptScore: Object.freeze({
      clean: true,
      mutationAuthority: 1,
      mutationCount: 1,
      visualCount: 2,
    }),
    testTitle: expected.testTitle,
    upstreamGeminiDispatches,
  });
}

export function expectedLiveEvidenceFileNames(
  scenario: LiveEvidenceScenario,
): readonly string[] {
  return [
    `${scenario}-01-preview-before-consent.jpg`,
    `${scenario}-02-proposal-before-approval.jpg`,
    `${scenario}-03-result-awaiting-decision.jpg`,
    `${scenario}-04-receipt-ledger.jpg`,
  ];
}

function errorCode(error: unknown): string | null {
  if (!error || typeof error !== 'object' || !('code' in error)) return null;
  return typeof error.code === 'string' ? error.code : null;
}

function sameIdentity(left: LiveEvidenceStats, right: LiveEvidenceStats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

async function validateLiveEvidenceRoot(
  evidenceRoot: string,
  fileSystem: LiveEvidenceFileSystem,
  repositoryRoot: string,
): Promise<string> {
  const resolvedRoot = resolve(evidenceRoot);
  const resolvedRepositoryRoot = resolve(repositoryRoot);
  const rootWithinRepository = relative(resolvedRepositoryRoot, resolvedRoot);
  if (
    rootWithinRepository === '' ||
    isAbsolute(rootWithinRepository) ||
    rootWithinRepository.startsWith('..')
  ) {
    throw new Error(`Live evidence root must be a child of its trusted repository root: ${resolvedRoot}`);
  }
  const canonicalRepositoryRoot = await fileSystem.realpath(resolvedRepositoryRoot);
  let current = canonicalRepositoryRoot;
  for (const part of rootWithinRepository.split(/[\\/]/u).filter(Boolean)) {
    current = join(current, part);
    const currentStats = await fileSystem.lstat(current);
    if (currentStats.isSymbolicLink() || !currentStats.isDirectory()) {
      throw new Error(
        `Live evidence root must traverse only real directories below the trusted repository root: ${current}`,
      );
    }
  }
  const rootStats = await fileSystem.lstat(resolvedRoot);
  if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) {
    throw new Error(
      `Live evidence root must be a real directory, not a symbolic link or another file type: ${resolvedRoot}`,
    );
  }
  const canonicalRoot = await fileSystem.realpath(resolvedRoot);
  if (canonicalRoot !== current) {
    throw new Error(
      `Live evidence root must not traverse a symbolic-link ancestor: ${resolvedRoot}`,
    );
  }
  return canonicalRoot;
}

async function validateLiveEvidenceRun(
  evidenceRoot: string,
  runDirectory: string,
  fileSystem: LiveEvidenceFileSystem,
  repositoryRoot: string,
  allowMissing: boolean,
): Promise<LiveEvidenceStats | null> {
  const canonicalRoot = await validateLiveEvidenceRoot(
    evidenceRoot,
    fileSystem,
    repositoryRoot,
  );
  const resolvedRun = resolve(runDirectory);
  const runLabel = basename(resolvedRun);
  if (
    !/^\d{4}-\d{2}-\d{2}(?:-[a-z0-9-]+)?$/u.test(runLabel) ||
    dirname(resolvedRun) !== resolve(evidenceRoot)
  ) {
    throw new Error(
      `Live evidence run must be one validated dated child of ${resolve(evidenceRoot)}: ${resolvedRun}`,
    );
  }
  let runStats: LiveEvidenceStats;
  try {
    runStats = await fileSystem.lstat(resolvedRun);
  } catch (error: unknown) {
    if (allowMissing && errorCode(error) === 'ENOENT') return null;
    throw error;
  }
  if (runStats.isSymbolicLink() || !runStats.isDirectory()) {
    throw new Error(
      `Live evidence run path must be a real directory, not a symbolic link or another file type: ${resolvedRun}`,
    );
  }
  const canonicalRun = await fileSystem.realpath(resolvedRun);
  const contained = relative(canonicalRoot, canonicalRun);
  if (contained !== runLabel || isAbsolute(contained) || contained.startsWith('..')) {
    throw new Error(`Live evidence run escapes its trusted root: ${resolvedRun}`);
  }
  return runStats;
}

async function readDirectoryEntries(
  directory: string,
  fileSystem: LiveEvidenceFileSystem,
) {
  return fileSystem.readdir(directory, { withFileTypes: true });
}

async function assertExactRegularFiles(
  directory: string,
  expectedNames: readonly string[],
  fileSystem: LiveEvidenceFileSystem,
): Promise<void> {
  const entries = await readDirectoryEntries(directory, fileSystem);
  if (
    entries.some((entry) => !entry.isFile() || entry.isSymbolicLink()) ||
    JSON.stringify(entries.map((entry) => entry.name).sort()) !==
      JSON.stringify([...expectedNames].sort())
  ) {
    throw new Error(`Live evidence directory is incomplete or contains a non-regular file: ${directory}`);
  }
}

async function removeOwnedPath(
  path: string,
  identity: LiveEvidenceStats,
  fileSystem: LiveEvidenceFileSystem,
): Promise<void> {
  let current: LiveEvidenceStats;
  try {
    current = await fileSystem.lstat(path);
  } catch (error: unknown) {
    if (errorCode(error) === 'ENOENT') return;
    throw error;
  }
  if (!sameIdentity(current, identity)) {
    throw new Error(`Refusing to remove replaced live evidence path: ${path}`);
  }
  await fileSystem.rm(path, { force: true, recursive: true });
}

/**
 * Refuses a published scenario, cooperative publication lock, or abandoned
 * staging directory before browser navigation. Path checks defend against
 * stale and accidental local writes; they are not a boundary against an
 * actively malicious local process racing the final filesystem syscall.
 */
export async function assertLiveEvidenceScenarioIsFresh(
  runDirectory: string,
  scenario: LiveEvidenceScenario,
  fileSystem: LiveEvidenceFileSystem = nodeLiveEvidenceFileSystem,
  evidenceRoot: string = DEFAULT_LIVE_EVIDENCE_ROOT,
  repositoryRoot: string = resolve('.'),
): Promise<void> {
  const run = await validateLiveEvidenceRun(
    evidenceRoot,
    runDirectory,
    fileSystem,
    repositoryRoot,
    true,
  );
  if (!run) return;
  const entries = await readDirectoryEntries(runDirectory, fileSystem);
  const collision = entries.find(
    (entry) =>
      entry.name === scenario ||
      entry.name.startsWith('.staging-') ||
      entry.name.startsWith('.lock-'),
  );
  if (collision) {
    throw new Error(
      `Live evidence is append-only; ${runDirectory} already contains ${collision.name}. Use a fresh run label or inspect the abandoned entry.`,
    );
  }
}

/**
 * Writes all four frames into a private sibling directory, then publishes the
 * complete scenario with one same-filesystem directory rename. A cooperative
 * exclusive lock excludes duplicate publishers and fails overlapping runs
 * closed; inode checks keep cleanup from deleting a path replaced by another
 * process.
 */
export async function publishLiveEvidenceScenario(
  runDirectory: string,
  scenario: LiveEvidenceScenario,
  frames: readonly LiveEvidenceFrame[],
  summary: LiveEvidenceCaptureSummary,
  fileSystem: LiveEvidenceFileSystem = nodeLiveEvidenceFileSystem,
  evidenceRoot: string = DEFAULT_LIVE_EVIDENCE_ROOT,
  repositoryRoot: string = resolve('.'),
): Promise<void> {
  if (!isLiveEvidenceScenario(scenario)) {
    throw new Error('Live evidence scenario is not allowlisted.');
  }
  // Snapshot all caller-controlled values before the first await. The caller
  // may retain and mutate ordinary arrays/objects despite the readonly types;
  // no later filesystem path or manifest field may observe those mutations.
  const stableFrames = snapshotLiveEvidenceFrames(scenario, frames);
  const stableSummary = snapshotLiveEvidenceSummary(scenario, summary);
  const expected = [...expectedLiveEvidenceFileNames(scenario)].sort();

  await assertLiveEvidenceScenarioIsFresh(
    runDirectory,
    scenario,
    fileSystem,
    evidenceRoot,
    repositoryRoot,
  );
  try {
    await fileSystem.mkdir(runDirectory, { recursive: false });
  } catch (error: unknown) {
    if (errorCode(error) !== 'EEXIST') throw error;
  }
  const initialRunIdentity = await validateLiveEvidenceRun(
    evidenceRoot,
    runDirectory,
    fileSystem,
    repositoryRoot,
    false,
  );
  if (!initialRunIdentity) throw new Error(`Live evidence run was not created: ${runDirectory}`);

  const lockPath = join(runDirectory, `.lock-${scenario}`);
  await fileSystem.writeFile(lockPath, `${scenario}\n`, {
    encoding: 'utf8',
    flag: 'wx',
    flush: true,
  });
  const lockIdentity = await fileSystem.lstat(lockPath);
  let stagingDirectory: string | null = null;
  let stagingIdentity: LiveEvidenceStats | null = null;
  let published = false;
  const finalDirectory = join(runDirectory, scenario);
  try {
    const lockedEntries = await readDirectoryEntries(runDirectory, fileSystem);
    const conflict = lockedEntries.find(
      (entry) =>
        entry.name !== basename(lockPath) &&
        (entry.name === scenario ||
          entry.name.startsWith('.staging-') ||
          entry.name.startsWith('.lock-')),
    );
    if (conflict) {
      throw new Error(`Live evidence publication found a conflicting entry: ${conflict.name}`);
    }

    stagingDirectory = await fileSystem.mkdtemp(
      join(runDirectory, `.staging-${scenario}-`),
    );
    stagingIdentity = await fileSystem.lstat(stagingDirectory);
    if (stagingIdentity.isSymbolicLink() || !stagingIdentity.isDirectory()) {
      throw new Error(`Live evidence staging path is not a real directory: ${stagingDirectory}`);
    }

    for (const frame of stableFrames) {
      await fileSystem.writeFile(
        join(stagingDirectory, frame.fileName),
        frame.bytes,
        { flag: 'wx', flush: true },
      );
    }
    const frameManifest = Object.fromEntries(
      stableFrames
        .map((frame) => [
          frame.fileName,
          {
            bytes: frame.bytes.length,
            sha256: createHash('sha256').update(frame.bytes).digest('hex'),
          },
        ] as const)
        .sort(([left], [right]) => left.localeCompare(right)),
    );
    const captureBytes = Buffer.from(
      `${JSON.stringify(
        {
          version: 1,
          scenario,
          result: 'passed',
          reviewStatus: 'captured-awaiting-human-review',
          companionTurnPosts: stableSummary.companionTurnPosts,
          proof: stableSummary.proof,
          receiptScore: stableSummary.receiptScore,
          testTitle: stableSummary.testTitle,
          upstreamGeminiDispatches: stableSummary.upstreamGeminiDispatches,
          frames: frameManifest,
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
    await fileSystem.writeFile(
      join(stagingDirectory, 'capture.json'),
      captureBytes,
      { flag: 'wx', flush: true },
    );
    const expectedPublishedFiles = [...expected, 'capture.json'].sort();
    await assertExactRegularFiles(
      stagingDirectory,
      expectedPublishedFiles,
      fileSystem,
    );

    const currentRunIdentity = await validateLiveEvidenceRun(
      evidenceRoot,
      runDirectory,
      fileSystem,
      repositoryRoot,
      false,
    );
    const currentStagingIdentity = await fileSystem.lstat(stagingDirectory);
    if (
      !currentRunIdentity ||
      !sameIdentity(initialRunIdentity, currentRunIdentity) ||
      !sameIdentity(stagingIdentity, currentStagingIdentity)
    ) {
      throw new Error(`Live evidence path identity changed before publication for ${scenario}.`);
    }
    try {
      await fileSystem.lstat(finalDirectory);
      throw new Error(`Live evidence scenario already exists: ${finalDirectory}`);
    } catch (error: unknown) {
      if (errorCode(error) !== 'ENOENT') throw error;
    }

    await fileSystem.rename(stagingDirectory, finalDirectory);
    published = true;
    const finalStats = await fileSystem.lstat(finalDirectory);
    if (
      finalStats.isSymbolicLink() ||
      !finalStats.isDirectory() ||
      !sameIdentity(stagingIdentity, finalStats)
    ) {
      throw new Error(`Published live evidence identity changed for ${scenario}.`);
    }
    await assertExactRegularFiles(finalDirectory, expectedPublishedFiles, fileSystem);
    for (const frame of stableFrames) {
      const publishedBytes = await fileSystem.readFile(join(finalDirectory, frame.fileName));
      if (!publishedBytes.equals(frame.bytes)) {
        throw new Error(`Published live evidence frame changed after rename: ${frame.fileName}`);
      }
    }
    const publishedCapture = await fileSystem.readFile(join(finalDirectory, 'capture.json'));
    if (!publishedCapture.equals(captureBytes)) {
      throw new Error(`Published live evidence capture manifest changed after rename for ${scenario}.`);
    }
    await removeOwnedPath(lockPath, lockIdentity, fileSystem);
  } catch (error: unknown) {
    const cleanupErrors: unknown[] = [error];
    try {
      if (published && stagingIdentity) {
        await removeOwnedPath(finalDirectory, stagingIdentity, fileSystem);
      } else if (stagingDirectory && stagingIdentity) {
        await removeOwnedPath(stagingDirectory, stagingIdentity, fileSystem);
      }
    } catch (cleanupError: unknown) {
      cleanupErrors.push(cleanupError);
    }
    try {
      await removeOwnedPath(lockPath, lockIdentity, fileSystem);
    } catch (cleanupError: unknown) {
      cleanupErrors.push(cleanupError);
    }
    if (cleanupErrors.length > 1) {
      throw new AggregateError(
        cleanupErrors,
        `Live evidence publication or owned-path cleanup failed for ${scenario}.`,
      );
    }
    throw error;
  }
}
