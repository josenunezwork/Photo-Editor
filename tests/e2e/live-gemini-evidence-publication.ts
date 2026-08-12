import { createHash } from "node:crypto";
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
} from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

type NodeFsPromises = typeof import("node:fs/promises");
type LiveEvidenceStats = Awaited<ReturnType<NodeFsPromises["lstat"]>>;

export type LiveEvidenceFileSystem = Pick<
  NodeFsPromises,
  | "lstat"
  | "mkdir"
  | "mkdtemp"
  | "readFile"
  | "readdir"
  | "realpath"
  | "rename"
  | "rm"
  | "writeFile"
>;
export type LiveEvidenceScenario =
  | "opacity-42"
  | "flip-horizontal"
  | "gaussian-blur-2";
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

const DEFAULT_LIVE_EVIDENCE_ROOT = resolve("docs/evidence/live-gemini");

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
  if (!error || typeof error !== "object" || !("code" in error)) return null;
  return typeof error.code === "string" ? error.code : null;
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
    isAbsolute(rootWithinRepository) ||
    rootWithinRepository.startsWith("..")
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
    if (allowMissing && errorCode(error) === "ENOENT") return null;
    throw error;
  }
  if (runStats.isSymbolicLink() || !runStats.isDirectory()) {
    throw new Error(
      `Live evidence run path must be a real directory, not a symbolic link or another file type: ${resolvedRun}`,
    );
  }
  const canonicalRun = await fileSystem.realpath(resolvedRun);
  const contained = relative(canonicalRoot, canonicalRun);
  if (contained !== runLabel || isAbsolute(contained) || contained.startsWith("..")) {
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
    if (errorCode(error) === "ENOENT") return;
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
  repositoryRoot: string = resolve("."),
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
      entry.name.startsWith(".staging-") ||
      entry.name.startsWith(".lock-"),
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
 * exclusive lock serializes ordinary concurrent publishers; inode checks keep
 * cleanup from deleting a path replaced by another process.
 */
export async function publishLiveEvidenceScenario(
  runDirectory: string,
  scenario: LiveEvidenceScenario,
  frames: readonly LiveEvidenceFrame[],
  summary: LiveEvidenceCaptureSummary,
  fileSystem: LiveEvidenceFileSystem = nodeLiveEvidenceFileSystem,
  evidenceRoot: string = DEFAULT_LIVE_EVIDENCE_ROOT,
  repositoryRoot: string = resolve("."),
): Promise<void> {
  const expected = [...expectedLiveEvidenceFileNames(scenario)].sort();
  const actual = frames.map((frame) => frame.fileName).sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `Live evidence for ${scenario} must contain exactly four reviewed frames.`,
    );
  }
  if (
    summary.companionTurnPosts !== 1 ||
    !Number.isSafeInteger(summary.upstreamGeminiDispatches) ||
    summary.upstreamGeminiDispatches < 1 ||
    summary.upstreamGeminiDispatches > 2 ||
    !summary.proof ||
    !summary.testTitle ||
    summary.receiptScore.clean !== true ||
    summary.receiptScore.mutationAuthority !== 1 ||
    summary.receiptScore.mutationCount !== 1 ||
    summary.receiptScore.visualCount !== 2
  ) {
    throw new Error(`Live evidence summary for ${scenario} is out of policy.`);
  }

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
    if (errorCode(error) !== "EEXIST") throw error;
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
    encoding: "utf8",
    flag: "wx",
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
          entry.name.startsWith(".staging-") ||
          entry.name.startsWith(".lock-")),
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

    for (const frame of frames) {
      await fileSystem.writeFile(
        join(stagingDirectory, frame.fileName),
        frame.bytes,
        { flag: "wx", flush: true },
      );
    }
    const frameManifest = Object.fromEntries(
      frames
        .map((frame) => [
          frame.fileName,
          {
            bytes: frame.bytes.length,
            sha256: createHash("sha256").update(frame.bytes).digest("hex"),
          },
        ])
        .sort(([left], [right]) => left.localeCompare(right)),
    );
    const captureBytes = Buffer.from(
      `${JSON.stringify(
        {
          version: 1,
          scenario,
          result: "passed",
          reviewStatus: "captured-awaiting-human-review",
          ...summary,
          frames: frameManifest,
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    await fileSystem.writeFile(
      join(stagingDirectory, "capture.json"),
      captureBytes,
      { flag: "wx", flush: true },
    );
    const expectedPublishedFiles = [...expected, "capture.json"].sort();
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
      if (errorCode(error) !== "ENOENT") throw error;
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
    for (const frame of frames) {
      const publishedBytes = await fileSystem.readFile(join(finalDirectory, frame.fileName));
      if (!publishedBytes.equals(frame.bytes)) {
        throw new Error(`Published live evidence frame changed after rename: ${frame.fileName}`);
      }
    }
    const publishedCapture = await fileSystem.readFile(join(finalDirectory, "capture.json"));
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
