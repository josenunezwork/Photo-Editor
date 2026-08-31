import { fstatSync } from 'node:fs';
import { chmod, mkdtemp, open, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import {
  consumeLiveBrowserEvaluationAdmissionTitle,
  createLiveBrowserEvaluationAdmission,
} from './agent-run-live-admission';

// The repository's Vitest include list deliberately collects only the live
// scorer from tests/e2e/. Keep the provider-free publication tests reachable
// from this owned scripts test without widening the global test configuration.
import '../tests/e2e/live-gemini-evidence-publication.test';

const cleanupDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    cleanupDirectories.splice(0).map((directory) =>
      rm(directory, { force: true, recursive: true }),
    ),
  );
});

describe('live browser evaluation admission', () => {
  it('removes the admission path and directory while preserving the open descriptor', async () => {
    const now = 1_800_000_000_000;
    let createdDirectory: string | null = null;
    const admission = await createLiveBrowserEvaluationAdmission(
      'unlinked exact billed title',
      now,
      {
        makeTemporaryDirectory: async (prefix) => {
          const directory = await mkdtemp(prefix);
          createdDirectory = directory;
          cleanupDirectories.push(directory);
          return directory;
        },
      },
    );
    if (!createdDirectory) throw new Error('Admission directory was not observed.');

    await expect(stat(join(createdDirectory, 'admission.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(stat(createdDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(
      consumeLiveBrowserEvaluationAdmissionTitle(
        admission.fileDescriptor,
        now + 1,
        false,
      ),
    ).toBe('unlinked exact billed title');
    await admission.dispose();
  });

  it('consumes one exact title once from the wrapper-owned descriptor', async () => {
    const now = 1_800_000_000_000;
    const admission = await createLiveBrowserEvaluationAdmission(
      'one exact billed title',
      now,
    );
    expect(
      consumeLiveBrowserEvaluationAdmissionTitle(
        admission.fileDescriptor,
        now + 1,
        false,
      ),
    ).toBe('one exact billed title');
    expect(
      consumeLiveBrowserEvaluationAdmissionTitle(
        admission.fileDescriptor,
        now + 2,
        false,
      ),
    ).toBeNull();
    await admission.dispose();
  });

  it('rejects expired, malformed, and over-permissive descriptors', async () => {
    const now = 1_800_000_000_000;
    const expired = await createLiveBrowserEvaluationAdmission('expired', now);
    expect(
      consumeLiveBrowserEvaluationAdmissionTitle(
        expired.fileDescriptor,
        now + 10 * 60 * 1_000 + 1,
        false,
      ),
    ).toBeNull();
    await expired.dispose();

    const directory = await mkdtemp(join(tmpdir(), 'gimpshop-live-admission-test-'));
    cleanupDirectories.push(directory);
    const malformedPath = join(directory, 'malformed.json');
    await writeFile(malformedPath, 'not-json', { mode: 0o600 });
    const malformed = await open(malformedPath, 'r');
    expect(
      consumeLiveBrowserEvaluationAdmissionTitle(malformed.fd, Date.now(), false),
    ).toBeNull();
    await malformed.close();

    if (process.platform !== 'win32') {
      const permissivePath = join(directory, 'permissive.json');
      await writeFile(
        permissivePath,
        JSON.stringify({
          expiresAt: Date.now() + 1_000,
          title: 'exact title',
          version: 1,
        }),
        { mode: 0o600 },
      );
      await chmod(permissivePath, 0o644);
      const permissive = await open(permissivePath, 'r');
      expect(
        consumeLiveBrowserEvaluationAdmissionTitle(
          permissive.fd,
          Date.now(),
          false,
        ),
      ).toBeNull();
      await permissive.close();
    }
  });

  it('closes the inherited descriptor after a valid or malformed production read', async () => {
    const now = 1_800_000_000_000;
    const admission = await createLiveBrowserEvaluationAdmission('close after read', now);
    const descriptor = admission.fileDescriptor;
    expect(consumeLiveBrowserEvaluationAdmissionTitle(descriptor, now + 1)).toBe(
      'close after read',
    );
    expect(() => fstatSync(descriptor)).toThrow();
    await admission.dispose().catch(() => undefined);

    const directory = await mkdtemp(join(tmpdir(), 'gimpshop-live-admission-test-'));
    cleanupDirectories.push(directory);
    const malformedPath = join(directory, 'malformed-close.json');
    await writeFile(malformedPath, 'not-json', { mode: 0o600 });
    const malformed = await open(malformedPath, 'r');
    const malformedDescriptor = malformed.fd;
    expect(consumeLiveBrowserEvaluationAdmissionTitle(malformedDescriptor, now)).toBeNull();
    expect(() => fstatSync(malformedDescriptor)).toThrow();
    await malformed.close().catch(() => undefined);
  });

  it('leaves a non-file descriptor open after a failed production read', async () => {
    const now = 1_800_000_000_000;
    const directory = await mkdtemp(join(tmpdir(), 'gimpshop-live-admission-test-'));
    cleanupDirectories.push(directory);
    const directoryHandle = await open(directory, 'r');
    const descriptor = directoryHandle.fd;

    expect(consumeLiveBrowserEvaluationAdmissionTitle(descriptor, now)).toBeNull();
    expect(() => fstatSync(descriptor)).not.toThrow();
    await directoryHandle.close();
  });

  it('rejects invalid creation titles before allocating a descriptor', async () => {
    await expect(createLiveBrowserEvaluationAdmission('', 1_800_000_000_000)).rejects.toThrow(
      /title or time is invalid/u,
    );
    await expect(
      createLiveBrowserEvaluationAdmission(' leading', 1_800_000_000_000),
    ).rejects.toThrow(/title or time is invalid/u);
    await expect(
      createLiveBrowserEvaluationAdmission('x'.repeat(257), 1_800_000_000_000),
    ).rejects.toThrow(/title or time is invalid/u);
    await expect(
      createLiveBrowserEvaluationAdmission('valid title', Number.NaN),
    ).rejects.toThrow(/title or time is invalid/u);
    await expect(
      createLiveBrowserEvaluationAdmission('valid title', Number.MAX_SAFE_INTEGER),
    ).rejects.toThrow(/title or time is invalid/u);
  });

  it('requires exact payload keys, version, title, and bounded expiry', async () => {
    const now = 1_800_000_000_000;
    const directory = await mkdtemp(join(tmpdir(), 'gimpshop-live-admission-test-'));
    cleanupDirectories.push(directory);
    const payloads: readonly Record<string, unknown>[] = [
      { expiresAt: now + 1_000, title: 'exact title', version: 1, extra: true },
      { expiresAt: now + 1_000, version: 1 },
      { expiresAt: now + 1_000, title: 'exact title', version: 2 },
      { expiresAt: now + 1_000, title: ' trailing ', version: 1 },
      { expiresAt: now + 10 * 60 * 1_000 + 1, title: 'exact title', version: 1 },
      { expiresAt: now - 1, title: 'exact title', version: 1 },
    ];
    for (const [index, payload] of payloads.entries()) {
      const path = join(directory, `payload-${index.toString()}.json`);
      await writeFile(path, JSON.stringify(payload), { mode: 0o600 });
      const handle = await open(path, 'r');
      expect(consumeLiveBrowserEvaluationAdmissionTitle(handle.fd, now, false)).toBeNull();
      await handle.close();
    }

    const boundaryPath = join(directory, 'boundary.json');
    await writeFile(
      boundaryPath,
      JSON.stringify({ expiresAt: now, title: 'exact boundary title', version: 1 }),
      { mode: 0o600 },
    );
    const boundary = await open(boundaryPath, 'r');
    expect(
      consumeLiveBrowserEvaluationAdmissionTitle(boundary.fd, now, false),
    ).toBe('exact boundary title');
    await boundary.close();
  });

  it('rejects empty, oversized, and non-file descriptors', async () => {
    const now = 1_800_000_000_000;
    const directory = await mkdtemp(join(tmpdir(), 'gimpshop-live-admission-test-'));
    cleanupDirectories.push(directory);
    const emptyPath = join(directory, 'empty.json');
    const oversizedPath = join(directory, 'oversized.json');
    await writeFile(emptyPath, '', { mode: 0o600 });
    await writeFile(oversizedPath, 'x'.repeat(4_097), { mode: 0o600 });
    for (const path of [emptyPath, oversizedPath]) {
      const handle = await open(path, 'r');
      expect(consumeLiveBrowserEvaluationAdmissionTitle(handle.fd, now, false)).toBeNull();
      await handle.close();
    }
    const directoryHandle = await open(directory, 'r');
    expect(
      consumeLiveBrowserEvaluationAdmissionTitle(directoryHandle.fd, now, false),
    ).toBeNull();
    await directoryHandle.close();
    expect(consumeLiveBrowserEvaluationAdmissionTitle(2, now, false)).toBeNull();
    expect(consumeLiveBrowserEvaluationAdmissionTitle(Number.NaN, now, false)).toBeNull();

    const invalidClockAdmission = await createLiveBrowserEvaluationAdmission('clock check', now);
    expect(
      consumeLiveBrowserEvaluationAdmissionTitle(
        invalidClockAdmission.fileDescriptor,
        Number.NaN,
        false,
      ),
    ).toBeNull();
    await invalidClockAdmission.dispose();
  });
});
