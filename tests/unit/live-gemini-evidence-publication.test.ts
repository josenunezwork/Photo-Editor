import { mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertLiveEvidenceScenarioIsFresh,
  expectedLiveEvidenceFileNames,
  nodeLiveEvidenceFileSystem,
  publishLiveEvidenceScenario,
  type LiveEvidenceFileSystem,
  type LiveEvidenceScenario,
} from './live-gemini-evidence-publication';

const cleanupDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    cleanupDirectories.splice(0).map((directory) =>
      rm(directory, { force: true, recursive: true }),
    ),
  );
});

function frames(scenario: LiveEvidenceScenario) {
  return expectedLiveEvidenceFileNames(scenario).map((fileName, index) => ({
    bytes: jpegFrameBytes(index),
    fileName,
  }));
}

function jpegFrameBytes(seed = 0): Buffer {
  return Buffer.from([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x84, 0x05, 0xa0, 0x03,
    0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00,
    0xff, 0xda, 0x00, 0x0c, 0x03,
    0x01, 0x00, 0x02, 0x00, 0x03, 0x00, 0x00, 0x3f, 0x00,
    seed & 0x7f,
    0xff, 0xd9,
  ]);
}

const summary = Object.freeze({
  companionTurnPosts: 1 as const,
  proof: 'opacity-0.42-revision-1-to-2-history-0-to-1',
  receiptScore: Object.freeze({
    clean: true,
    mutationAuthority: 1,
    mutationCount: 1,
    visualCount: 2,
  }),
  testTitle:
    'live Gemini applies the exact active-layer opacity request with a reviewed local mutation',
  upstreamGeminiDispatches: 1,
});

const flipSummary = Object.freeze({
  ...summary,
  proof: 'row-local-pixel-mirror-revision-1-to-2-history-0-to-1',
  testTitle:
    'live Gemini flips the active raster layer horizontally with one checked revision',
});

describe('live Gemini evidence publication', () => {
  it('publishes a complete scenario with one final directory rename', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gimpshop-live-evidence-test-'));
    cleanupDirectories.push(directory);
    const runDirectory = join(directory, '2026-08-12-test');
    await publishLiveEvidenceScenario(
      runDirectory,
      'opacity-42',
      frames('opacity-42'),
      summary,
      nodeLiveEvidenceFileSystem,
      directory,
      dirname(directory),
    );
    expect((await readdir(runDirectory)).sort()).toEqual(['opacity-42']);
    expect((await readdir(join(runDirectory, 'opacity-42'))).sort()).toEqual(
      [...expectedLiveEvidenceFileNames('opacity-42'), 'capture.json'].sort(),
    );
    const capture = JSON.parse(
      await readFile(join(runDirectory, 'opacity-42', 'capture.json'), 'utf8'),
    ) as Record<string, unknown>;
    expect(capture).toMatchObject({
      result: 'passed',
      reviewStatus: 'captured-awaiting-human-review',
      scenario: 'opacity-42',
      upstreamGeminiDispatches: 1,
      version: 1,
    });
    await expect(
      assertLiveEvidenceScenarioIsFresh(
        runDirectory,
        'opacity-42',
        nodeLiveEvidenceFileSystem,
        directory,
        dirname(directory),
      ),
    ).rejects.toThrow(/append-only/u);
  });

  it('snapshots mutable frame and summary inputs before any filesystem await', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gimpshop-live-evidence-test-'));
    cleanupDirectories.push(directory);
    const runDirectory = join(directory, '2026-08-12-test');
    const mutableFrames = frames('opacity-42');
    const mutableSummary = {
      ...summary,
      receiptScore: { ...summary.receiptScore },
    };
    const publication = publishLiveEvidenceScenario(
      runDirectory,
      'opacity-42',
      mutableFrames,
      mutableSummary,
      nodeLiveEvidenceFileSystem,
      directory,
      dirname(directory),
    );
    mutableFrames[0]!.fileName = '../../../escaped.jpg';
    mutableFrames[0]!.bytes.fill(0);
    // @ts-expect-error Deliberately mutate the validated literal after publication begins.
    mutableSummary.proof = 'changed-after-validation';
    // @ts-expect-error Deliberately mutate the validated literal after publication begins.
    mutableSummary.receiptScore.mutationCount = 99;
    await publication;

    expect(await readdir(join(runDirectory, 'opacity-42'))).toEqual(
      expect.arrayContaining(expectedLiveEvidenceFileNames('opacity-42') as string[]),
    );
    await expect(readFile(join(directory, 'escaped.jpg'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    const capture = JSON.parse(
      await readFile(join(runDirectory, 'opacity-42', 'capture.json'), 'utf8'),
    ) as Record<string, unknown>;
    expect(capture).toMatchObject({
      proof: summary.proof,
      receiptScore: summary.receiptScore,
    });
  });

  it('serializes only allowlisted summary fields and refuses scenario/title drift', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gimpshop-live-evidence-test-'));
    cleanupDirectories.push(directory);
    const runDirectory = join(directory, '2026-08-12-test');
    const summaryWithOverrides = {
      ...summary,
      result: 'failed',
      reviewStatus: 'approved',
      scenario: 'flip-horizontal',
      version: 99,
    };
    await publishLiveEvidenceScenario(
      runDirectory,
      'opacity-42',
      frames('opacity-42'),
      summaryWithOverrides,
      nodeLiveEvidenceFileSystem,
      directory,
      dirname(directory),
    );
    const capture = JSON.parse(
      await readFile(join(runDirectory, 'opacity-42', 'capture.json'), 'utf8'),
    ) as Record<string, unknown>;
    expect(capture).toMatchObject({
      result: 'passed',
      reviewStatus: 'captured-awaiting-human-review',
      scenario: 'opacity-42',
      version: 1,
    });

    await expect(
      publishLiveEvidenceScenario(
        join(directory, '2026-08-13-test'),
        'opacity-42',
        frames('opacity-42'),
        { ...summary, testTitle: 'live Gemini title for a different scenario' },
        nodeLiveEvidenceFileSystem,
        directory,
        dirname(directory),
      ),
    ).rejects.toThrow(/out of policy/u);
  });

  it('reads dispatch count once before validating and serializing it', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gimpshop-live-evidence-test-'));
    cleanupDirectories.push(directory);
    const runDirectory = join(directory, '2026-08-12-test');
    let dispatchReads = 0;
    const accessorSummary = { ...summary };
    Object.defineProperty(accessorSummary, 'upstreamGeminiDispatches', {
      enumerable: true,
      get: () => {
        dispatchReads += 1;
        return dispatchReads === 1 ? 1 : 999;
      },
    });
    await publishLiveEvidenceScenario(
      runDirectory,
      'opacity-42',
      frames('opacity-42'),
      accessorSummary,
      nodeLiveEvidenceFileSystem,
      directory,
      dirname(directory),
    );
    const capture = JSON.parse(
      await readFile(join(runDirectory, 'opacity-42', 'capture.json'), 'utf8'),
    ) as Record<string, unknown>;
    expect(dispatchReads).toBe(1);
    expect(capture.upstreamGeminiDispatches).toBe(1);
  });

  it('rejects empty, malformed, wrong-dimension, and oversized frame bytes before writing', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gimpshop-live-evidence-test-'));
    cleanupDirectories.push(directory);
    const precisionZero = jpegFrameBytes();
    precisionZero[6] = 0;
    const oversized = Buffer.concat([
      jpegFrameBytes().subarray(0, -2),
      Buffer.alloc(500_001),
      Buffer.from([0xff, 0xd9]),
    ]);
    const invalidFrames = [
      Buffer.alloc(0),
      Buffer.from('not-a-jpeg'),
      Buffer.from([
        0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x01, 0x00, 0x01,
        0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00,
        0xff, 0xda, 0x00, 0x0c, 0x03, 0x01, 0x00, 0x02, 0x00, 0x03, 0x00,
        0x00, 0x3f, 0x00, 0x00, 0xff, 0xd9,
      ]),
      precisionZero,
      oversized,
    ];
    for (const [index, bytes] of invalidFrames.entries()) {
      const candidateFrames = frames('opacity-42');
      candidateFrames[0]!.bytes = bytes;
      await expect(
        publishLiveEvidenceScenario(
          join(directory, `2026-08-${(20 + index).toString()}-test`),
          'opacity-42',
          candidateFrames,
          summary,
          nodeLiveEvidenceFileSystem,
          directory,
          dirname(directory),
        ),
      ).rejects.toThrow(/must be a 1440 × 900 structurally valid Playwright JPEG/u);
    }
    expect((await readdir(directory)).filter((entry) => entry.startsWith('2026-'))).toEqual([]);
  });

  it('removes private staging bytes and publishes no final directory after a write failure', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gimpshop-live-evidence-test-'));
    cleanupDirectories.push(directory);
    const runDirectory = join(directory, '2026-08-12-test');
    let writes = 0;
    const failingFileSystem: LiveEvidenceFileSystem = {
      ...nodeLiveEvidenceFileSystem,
      writeFile: (async (...args: Parameters<LiveEvidenceFileSystem['writeFile']>) => {
        writes += 1;
        if (writes === 2) throw new Error('injected-write-failure');
        return nodeLiveEvidenceFileSystem.writeFile(...args);
      }) as LiveEvidenceFileSystem['writeFile'],
    };
    await expect(
      publishLiveEvidenceScenario(
        runDirectory,
        'opacity-42',
        frames('opacity-42'),
        summary,
        failingFileSystem,
        directory,
        dirname(directory),
      ),
    ).rejects.toThrow('injected-write-failure');
    expect(await readdir(runDirectory)).toEqual([]);
    await expect(
      assertLiveEvidenceScenarioIsFresh(
        runDirectory,
        'opacity-42',
        nodeLiveEvidenceFileSystem,
        directory,
        dirname(directory),
      ),
    ).resolves.toBeUndefined();
  });

  it('surfaces cleanup failure instead of hiding a partially staged error', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gimpshop-live-evidence-test-'));
    cleanupDirectories.push(directory);
    const runDirectory = join(directory, '2026-08-12-test');
    const failingFileSystem: LiveEvidenceFileSystem = {
      ...nodeLiveEvidenceFileSystem,
      rename: (async () => {
        throw new Error('injected-rename-failure');
      }) as LiveEvidenceFileSystem['rename'],
      rm: (async () => {
        throw new Error('injected-cleanup-failure');
      }) as LiveEvidenceFileSystem['rm'],
    };
    await expect(
      publishLiveEvidenceScenario(
        runDirectory,
        'opacity-42',
        frames('opacity-42'),
        summary,
        failingFileSystem,
        directory,
        dirname(directory),
      ),
    ).rejects.toMatchObject({
      errors: expect.arrayContaining([
        expect.objectContaining({ message: 'injected-rename-failure' }),
        expect.objectContaining({ message: 'injected-cleanup-failure' }),
      ]),
    });
    expect(
      (await readdir(runDirectory)).some((entry) =>
        entry.startsWith('.staging-opacity-42-'),
      ),
    ).toBe(true);
  });

  it('refuses a symlinked run directory before writing evidence', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gimpshop-live-evidence-test-'));
    cleanupDirectories.push(directory);
    const outsideDirectory = join(directory, 'outside-target');
    const runDirectory = join(directory, '2026-08-12-test');
    await mkdir(outsideDirectory);
    await symlink(outsideDirectory, runDirectory, 'dir');

    await expect(
      assertLiveEvidenceScenarioIsFresh(
        runDirectory,
        'opacity-42',
        nodeLiveEvidenceFileSystem,
        directory,
        dirname(directory),
      ),
    ).rejects.toThrow(/real directory/u);
    await expect(
      publishLiveEvidenceScenario(
        runDirectory,
        'opacity-42',
        frames('opacity-42'),
        summary,
        nodeLiveEvidenceFileSystem,
        directory,
        dirname(directory),
      ),
    ).rejects.toThrow(/real directory/u);
    expect(await readdir(outsideDirectory)).toEqual([]);
  });

  it('refuses a symlinked evidence root before creating a run directory', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gimpshop-live-evidence-test-'));
    cleanupDirectories.push(directory);
    const outsideDirectory = join(directory, 'outside-target');
    const evidenceRoot = join(directory, 'live-gemini');
    const runDirectory = join(evidenceRoot, '2026-08-12-test');
    await mkdir(outsideDirectory);
    await symlink(outsideDirectory, evidenceRoot, 'dir');

    await expect(
      assertLiveEvidenceScenarioIsFresh(
        runDirectory,
        'opacity-42',
        nodeLiveEvidenceFileSystem,
        evidenceRoot,
        directory,
      ),
    ).rejects.toThrow(/real director/u);
    await expect(
      publishLiveEvidenceScenario(
        runDirectory,
        'opacity-42',
        frames('opacity-42'),
        summary,
        nodeLiveEvidenceFileSystem,
        evidenceRoot,
        directory,
      ),
    ).rejects.toThrow(/real director/u);
    expect(await readdir(outsideDirectory)).toEqual([]);
  });

  it('rejects an evidence root outside the trusted repository before creating a run', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gimpshop-live-evidence-test-'));
    cleanupDirectories.push(directory);
    const repositoryRoot = join(directory, 'repository');
    const outsideRoot = join(directory, 'outside-root');
    const runDirectory = join(outsideRoot, '2026-08-12-test');
    await mkdir(repositoryRoot);
    await mkdir(outsideRoot);

    await expect(
      assertLiveEvidenceScenarioIsFresh(
        runDirectory,
        'opacity-42',
        nodeLiveEvidenceFileSystem,
        outsideRoot,
        repositoryRoot,
      ),
    ).rejects.toThrow(/child of its trusted repository root/u);
    await expect(
      publishLiveEvidenceScenario(
        runDirectory,
        'opacity-42',
        frames('opacity-42'),
        summary,
        nodeLiveEvidenceFileSystem,
        outsideRoot,
        repositoryRoot,
      ),
    ).rejects.toThrow(/child of its trusted repository root/u);
    expect(await readdir(outsideRoot)).toEqual([]);
  });

  it('rejects the repository root itself as an evidence root', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gimpshop-live-evidence-test-'));
    cleanupDirectories.push(directory);
    const runDirectory = join(directory, '2026-08-12-test');

    await expect(
      assertLiveEvidenceScenarioIsFresh(
        runDirectory,
        'opacity-42',
        nodeLiveEvidenceFileSystem,
        directory,
        directory,
      ),
    ).rejects.toThrow(/child of its trusted repository root/u);
    await expect(
      publishLiveEvidenceScenario(
        runDirectory,
        'opacity-42',
        frames('opacity-42'),
        summary,
        nodeLiveEvidenceFileSystem,
        directory,
        directory,
      ),
    ).rejects.toThrow(/child of its trusted repository root/u);
    expect(await readdir(directory)).toEqual([]);
  });

  it('rejects a staged frame replaced by a symlink and publishes nothing', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gimpshop-live-evidence-test-'));
    cleanupDirectories.push(directory);
    const runDirectory = join(directory, '2026-08-12-test');
    const outsideFile = join(directory, 'outside-frame.jpg');
    await writeFile(outsideFile, 'outside');
    let replaced = false;
    const replacingFileSystem: LiveEvidenceFileSystem = {
      ...nodeLiveEvidenceFileSystem,
      writeFile: (async (...args: Parameters<LiveEvidenceFileSystem['writeFile']>) => {
        const result = await nodeLiveEvidenceFileSystem.writeFile(...args);
        const path = String(args[0]);
        if (!replaced && path.endsWith('-01-preview-before-consent.jpg')) {
          replaced = true;
          await unlink(path);
          await symlink(outsideFile, path, 'file');
        }
        return result;
      }) as LiveEvidenceFileSystem['writeFile'],
    };

    await expect(
      publishLiveEvidenceScenario(
        runDirectory,
        'opacity-42',
        frames('opacity-42'),
        summary,
        replacingFileSystem,
        directory,
        dirname(directory),
      ),
    ).rejects.toThrow(/non-regular file/u);
    expect(await readdir(runDirectory)).toEqual([]);
    expect(await readFile(outsideFile, 'utf8')).toBe('outside');
  });

  it('rechecks published bytes and removes its owned final directory after mutation', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gimpshop-live-evidence-test-'));
    cleanupDirectories.push(directory);
    const runDirectory = join(directory, '2026-08-12-test');
    const mutatingFileSystem: LiveEvidenceFileSystem = {
      ...nodeLiveEvidenceFileSystem,
      rename: (async (...args: Parameters<LiveEvidenceFileSystem['rename']>) => {
        await rename(...args);
        await writeFile(
          join(String(args[1]), 'opacity-42-01-preview-before-consent.jpg'),
          'mutated',
        );
      }) as LiveEvidenceFileSystem['rename'],
    };

    await expect(
      publishLiveEvidenceScenario(
        runDirectory,
        'opacity-42',
        frames('opacity-42'),
        summary,
        mutatingFileSystem,
        directory,
        dirname(directory),
      ),
    ).rejects.toThrow(/changed after rename/u);
    expect(await readdir(runDirectory)).toEqual([]);
  });

  it('serializes concurrent publishers with one complete winner and no residue', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gimpshop-live-evidence-test-'));
    cleanupDirectories.push(directory);
    const runDirectory = join(directory, '2026-08-12-test');
    const attempts = await Promise.allSettled([
      publishLiveEvidenceScenario(
        runDirectory,
        'opacity-42',
        frames('opacity-42'),
        summary,
        nodeLiveEvidenceFileSystem,
        directory,
        dirname(directory),
      ),
      publishLiveEvidenceScenario(
        runDirectory,
        'opacity-42',
        frames('opacity-42'),
        summary,
        nodeLiveEvidenceFileSystem,
        directory,
        dirname(directory),
      ),
    ]);
    expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter((attempt) => attempt.status === 'rejected')).toHaveLength(1);
    expect(await readdir(runDirectory)).toEqual(['opacity-42']);
    expect((await readdir(join(runDirectory, 'opacity-42'))).sort()).toEqual(
      [...expectedLiveEvidenceFileNames('opacity-42'), 'capture.json'].sort(),
    );
  });

  it('fails closed when distinct scenario locks overlap', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gimpshop-live-evidence-test-'));
    cleanupDirectories.push(directory);
    const runDirectory = join(directory, '2026-08-12-test');
    let lockWrites = 0;
    let releaseLocks: (() => void) | null = null;
    const bothLocksWritten = new Promise<void>((resolve) => {
      releaseLocks = resolve;
    });
    const overlappingFileSystem: LiveEvidenceFileSystem = {
      ...nodeLiveEvidenceFileSystem,
      writeFile: (async (...args: Parameters<LiveEvidenceFileSystem['writeFile']>) => {
        const result = await nodeLiveEvidenceFileSystem.writeFile(...args);
        if (String(args[0]).includes('/.lock-')) {
          lockWrites += 1;
          if (lockWrites === 2) releaseLocks?.();
          await bothLocksWritten;
        }
        return result;
      }) as LiveEvidenceFileSystem['writeFile'],
    };

    const attempts = await Promise.allSettled([
      publishLiveEvidenceScenario(
        runDirectory,
        'opacity-42',
        frames('opacity-42'),
        summary,
        overlappingFileSystem,
        directory,
        dirname(directory),
      ),
      publishLiveEvidenceScenario(
        runDirectory,
        'flip-horizontal',
        frames('flip-horizontal'),
        flipSummary,
        overlappingFileSystem,
        directory,
        dirname(directory),
      ),
    ]);
    expect(attempts.every((attempt) => attempt.status === 'rejected')).toBe(true);
    expect(await readdir(runDirectory)).toEqual([]);
  });
});
