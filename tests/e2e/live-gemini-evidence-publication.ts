import { createHash } from "node:crypto";
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";

type NodeFsPromises = typeof import("node:fs/promises");

export type LiveEvidenceFileSystem = Pick<
  NodeFsPromises,
  "lstat" | "mkdir" | "mkdtemp" | "readdir" | "rename" | "rm" | "writeFile"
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
  readdir,
  rename,
  rm,
  writeFile,
});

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

/**
 * Refuses a published scenario or abandoned staging directory before browser
 * navigation. A crash can leave a staging directory, but never a partially
 * published final scenario.
 */
export async function assertLiveEvidenceScenarioIsFresh(
  runDirectory: string,
  scenario: LiveEvidenceScenario,
  fileSystem: LiveEvidenceFileSystem = nodeLiveEvidenceFileSystem,
): Promise<void> {
  const parentDirectory = dirname(runDirectory);
  try {
    const parent = await fileSystem.lstat(parentDirectory);
    if (parent.isSymbolicLink() || !parent.isDirectory()) {
      throw new Error(
        `Live evidence root must be a real directory, not a symbolic link or another file type: ${parentDirectory}`,
      );
    }
  } catch (error: unknown) {
    if (errorCode(error) === "ENOENT") {
      throw new Error(
        `Live evidence root must already exist as a real directory: ${parentDirectory}`,
      );
    }
    throw error;
  }
  try {
    const run = await fileSystem.lstat(runDirectory);
    if (run.isSymbolicLink() || !run.isDirectory()) {
      throw new Error(
        `Live evidence run path must be a real directory, not a symbolic link or another file type: ${runDirectory}`,
      );
    }
  } catch (error: unknown) {
    if (errorCode(error) === "ENOENT") return;
    throw error;
  }
  let entries: readonly string[] = [];
  try {
    entries = await fileSystem.readdir(runDirectory);
  } catch (error: unknown) {
    if (errorCode(error) !== "ENOENT") throw error;
  }
  const collision = entries.find(
    (entry) => entry === scenario || entry.startsWith(".staging-"),
  );
  if (collision) {
    throw new Error(
      `Live evidence is append-only; ${runDirectory} already contains ${collision}. Use a fresh run label or inspect an abandoned staging directory.`,
    );
  }
}

/**
 * Writes all four frames into a private sibling directory, then publishes the
 * complete scenario with one same-filesystem directory rename. Cleanup errors
 * are reported alongside the primary failure instead of being swallowed.
 */
export async function publishLiveEvidenceScenario(
  runDirectory: string,
  scenario: LiveEvidenceScenario,
  frames: readonly LiveEvidenceFrame[],
  summary: LiveEvidenceCaptureSummary,
  fileSystem: LiveEvidenceFileSystem = nodeLiveEvidenceFileSystem,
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
  await assertLiveEvidenceScenarioIsFresh(runDirectory, scenario, fileSystem);
  await fileSystem.mkdir(runDirectory, { recursive: true });
  await assertLiveEvidenceScenarioIsFresh(runDirectory, scenario, fileSystem);
  const stagingDirectory = await fileSystem.mkdtemp(
    join(runDirectory, `.staging-${scenario}-`),
  );
  const finalDirectory = join(runDirectory, scenario);
  try {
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
    await fileSystem.writeFile(
      join(stagingDirectory, "capture.json"),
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
      { encoding: "utf8", flag: "wx", flush: true },
    );
    const staged = (await fileSystem.readdir(stagingDirectory)).sort();
    const expectedPublishedFiles = [...expected, "capture.json"].sort();
    if (JSON.stringify(staged) !== JSON.stringify(expectedPublishedFiles)) {
      throw new Error(`Staged live evidence for ${scenario} is incomplete.`);
    }
    await fileSystem.rename(stagingDirectory, finalDirectory);
  } catch (error: unknown) {
    try {
      await fileSystem.rm(stagingDirectory, { force: true, recursive: true });
    } catch (cleanupError: unknown) {
      throw new AggregateError(
        [error, cleanupError],
        `Live evidence publication and staging cleanup both failed for ${scenario}.`,
      );
    }
    throw error;
  }
  const published = (await fileSystem.readdir(finalDirectory)).sort();
  const expectedPublishedFiles = [...expected, "capture.json"].sort();
  if (JSON.stringify(published) !== JSON.stringify(expectedPublishedFiles)) {
    throw new Error(`Published live evidence for ${scenario} is incomplete.`);
  }
  const finalStats = await fileSystem.lstat(finalDirectory);
  if (finalStats.isSymbolicLink() || !finalStats.isDirectory()) {
    throw new Error(`Published live evidence for ${scenario} is not a real directory.`);
  }
}
