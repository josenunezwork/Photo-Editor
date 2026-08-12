import { mkdir, mkdtemp, readFile, readdir, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertLiveEvidenceScenarioIsFresh,
  expectedLiveEvidenceFileNames,
  nodeLiveEvidenceFileSystem,
  publishLiveEvidenceScenario,
  type LiveEvidenceFileSystem,
} from "./live-gemini-evidence-publication";

const cleanupDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    cleanupDirectories.splice(0).map((directory) =>
      rm(directory, { force: true, recursive: true }),
    ),
  );
});

function frames(scenario: "opacity-42") {
  return expectedLiveEvidenceFileNames(scenario).map((fileName, index) => ({
    bytes: Buffer.from(`frame-${index.toString()}`),
    fileName,
  }));
}

const summary = Object.freeze({
  companionTurnPosts: 1 as const,
  proof: "opacity-0.42-revision-1-to-2-history-0-to-1",
  receiptScore: Object.freeze({
    clean: true,
    mutationAuthority: 1,
    mutationCount: 1,
    visualCount: 2,
  }),
  testTitle:
    "live Gemini applies the exact active-layer opacity request with a reviewed local mutation",
  upstreamGeminiDispatches: 1,
});

describe("live Gemini evidence publication", () => {
  it("publishes a complete scenario with one final directory rename", async () => {
    const directory = await mkdtemp(join(tmpdir(), "gimpshop-live-evidence-test-"));
    cleanupDirectories.push(directory);
    const runDirectory = join(directory, "2026-08-12-test");
    await publishLiveEvidenceScenario(
      runDirectory,
      "opacity-42",
      frames("opacity-42"),
      summary,
    );
    expect((await readdir(runDirectory)).sort()).toEqual(["opacity-42"]);
    expect((await readdir(join(runDirectory, "opacity-42"))).sort()).toEqual(
      [...expectedLiveEvidenceFileNames("opacity-42"), "capture.json"].sort(),
    );
    const capture = JSON.parse(
      await readFile(join(runDirectory, "opacity-42", "capture.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(capture).toMatchObject({
      result: "passed",
      reviewStatus: "captured-awaiting-human-review",
      scenario: "opacity-42",
      upstreamGeminiDispatches: 1,
      version: 1,
    });
    await expect(
      assertLiveEvidenceScenarioIsFresh(runDirectory, "opacity-42"),
    ).rejects.toThrow(/append-only/u);
  });

  it("removes private staging bytes and publishes no final directory after a write failure", async () => {
    const directory = await mkdtemp(join(tmpdir(), "gimpshop-live-evidence-test-"));
    cleanupDirectories.push(directory);
    const runDirectory = join(directory, "2026-08-12-test");
    let writes = 0;
    const failingFileSystem: LiveEvidenceFileSystem = {
      ...nodeLiveEvidenceFileSystem,
      writeFile: (async (...args: Parameters<LiveEvidenceFileSystem["writeFile"]>) => {
        writes += 1;
        if (writes === 2) throw new Error("injected-write-failure");
        return nodeLiveEvidenceFileSystem.writeFile(...args);
      }) as LiveEvidenceFileSystem["writeFile"],
    };
    await expect(
      publishLiveEvidenceScenario(
        runDirectory,
        "opacity-42",
        frames("opacity-42"),
        summary,
        failingFileSystem,
      ),
    ).rejects.toThrow("injected-write-failure");
    expect(await readdir(runDirectory)).toEqual([]);
    await expect(
      assertLiveEvidenceScenarioIsFresh(runDirectory, "opacity-42"),
    ).resolves.toBeUndefined();
  });

  it("surfaces cleanup failure instead of hiding a partially staged error", async () => {
    const directory = await mkdtemp(join(tmpdir(), "gimpshop-live-evidence-test-"));
    cleanupDirectories.push(directory);
    const runDirectory = join(directory, "2026-08-12-test");
    const failingFileSystem: LiveEvidenceFileSystem = {
      ...nodeLiveEvidenceFileSystem,
      rename: (async () => {
        throw new Error("injected-rename-failure");
      }) as LiveEvidenceFileSystem["rename"],
      rm: (async () => {
        throw new Error("injected-cleanup-failure");
      }) as LiveEvidenceFileSystem["rm"],
    };
    await expect(
      publishLiveEvidenceScenario(
        runDirectory,
        "opacity-42",
        frames("opacity-42"),
        summary,
        failingFileSystem,
      ),
    ).rejects.toMatchObject({
      errors: expect.arrayContaining([
        expect.objectContaining({ message: "injected-rename-failure" }),
        expect.objectContaining({ message: "injected-cleanup-failure" }),
      ]),
    });
    expect(
      (await readdir(runDirectory)).some((entry) =>
        entry.startsWith(".staging-opacity-42-"),
      ),
    ).toBe(true);
  });

  it("refuses a symlinked run directory before writing evidence", async () => {
    const directory = await mkdtemp(join(tmpdir(), "gimpshop-live-evidence-test-"));
    cleanupDirectories.push(directory);
    const outsideDirectory = join(directory, "outside-target");
    const runDirectory = join(directory, "2026-08-12-test");
    await mkdir(outsideDirectory);
    await symlink(outsideDirectory, runDirectory, "dir");

    await expect(
      assertLiveEvidenceScenarioIsFresh(runDirectory, "opacity-42"),
    ).rejects.toThrow(/real directory/u);
    await expect(
      publishLiveEvidenceScenario(
        runDirectory,
        "opacity-42",
        frames("opacity-42"),
        summary,
      ),
    ).rejects.toThrow(/real directory/u);
    expect(await readdir(outsideDirectory)).toEqual([]);
  });

  it("refuses a symlinked evidence root before creating a run directory", async () => {
    const directory = await mkdtemp(join(tmpdir(), "gimpshop-live-evidence-test-"));
    cleanupDirectories.push(directory);
    const outsideDirectory = join(directory, "outside-target");
    const evidenceRoot = join(directory, "live-gemini");
    const runDirectory = join(evidenceRoot, "2026-08-12-test");
    await mkdir(outsideDirectory);
    await symlink(outsideDirectory, evidenceRoot, "dir");

    await expect(
      assertLiveEvidenceScenarioIsFresh(runDirectory, "opacity-42"),
    ).rejects.toThrow(/evidence root must be a real directory/u);
    await expect(
      publishLiveEvidenceScenario(
        runDirectory,
        "opacity-42",
        frames("opacity-42"),
        summary,
      ),
    ).rejects.toThrow(/evidence root must be a real directory/u);
    expect(await readdir(outsideDirectory)).toEqual([]);
  });
});
