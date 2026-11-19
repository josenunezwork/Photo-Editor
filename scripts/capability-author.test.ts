import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import {
  authorCapability,
  type CapabilityAuthoringSample,
} from '@/lib/automation/generalImage/capability/capabilityAuthoring';
import {
  CAPABILITY_SET_REDUCTION_EDGE,
  computeCapabilityPhotoDigest,
  parseSavedCapabilityJson,
  verifyCapabilityProof,
  type CapabilityNamedPhoto,
} from '@/lib/automation/generalImage/capability/capabilityProof';
import {
  CAPABILITY_MASK_NEAR_COVER_MARGIN_PX,
  CAPABILITY_MIN_HELD_OUT_PHOTOS,
  classifyExpectedPolarity,
  clusterPhotosIntoFamilies,
  resampleRgba8Deterministic,
  scoreMaskAgainstExpected,
  splitItemsByFamily,
  type CapabilityMaskBox,
} from '@/lib/automation/generalImage/capability/capabilityScoring';
import {
  CORNER_LOGO_CAPABILITY,
  RED_OVERLAY_CAPABILITY,
} from '@/lib/automation/generalImage/capability/capabilityTestFixtures';

import { openNodeCapabilitySandbox } from './catalogue/capabilityNodeSandbox';
import { CAPABILITY_AUTHOR_HELP, runCapabilityAuthorCli } from './capability-author';
import { decodeSource } from './marketplaceBatch/decode';

const SMB_ROOT = '/Users/josenunez/Projects/Photo Editor/tests/fixtures/photos/smb';
const SMB_MAILBOXES_DIR = join(SMB_ROOT, 'mailboxes');
const HAS_SMB_FIXTURES = existsSync(SMB_MAILBOXES_DIR);

function makePngBuffer(width: number, height: number, draw: (rgba: Uint8Array) => void): Buffer {
  const png = new PNG({ width, height });
  png.data.fill(255);
  draw(new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.byteLength));
  return PNG.sync.write(png);
}

/** Draws a distinct neutral-grey silhouette (`layout`) plus an optional blue bottom-right badge. */
function drawDistinctBadgePhoto(
  rgba: Uint8Array,
  width: number,
  height: number,
  layout: number,
  withBadge: boolean,
): void {
  for (let y = 0; y < 24; y += 1) {
    for (let x = 0; x < 24; x += 1) {
      let inside = false;
      if (layout === 0) inside = x >= 2 && x < 12 && y >= 2 && y < 22;
      else if (layout === 1) inside = x >= 12 && x < 22 && y >= 2 && y < 22;
      else if (layout === 2) inside = x >= 2 && x < 22 && y >= 2 && y < 11;
      else if (layout === 3) inside = x >= 2 && x < 22 && y >= 13 && y < 22;
      else if (layout === 4) inside = ((x + y) % 6) < 3 && x >= 2 && y >= 2;
      else inside = ((x * 2 + y) % 8) < 4 && x >= 2 && y >= 2;
      if (inside) {
        const p = (y * width + x) * 4;
        rgba[p] = 115;
        rgba[p + 1] = 115;
        rgba[p + 2] = 115;
        rgba[p + 3] = 255;
      }
    }
  }
  if (withBadge) {
    for (let y = 27; y < 31; y += 1) {
      for (let x = 25; x < 31; x += 1) {
        const p = (y * width + x) * 4;
        rgba[p] = 20;
        rgba[p + 1] = 45;
        rgba[p + 2] = 210;
        rgba[p + 3] = 255;
      }
    }
  }
}

const GOOD_BADGE_SOURCE = `
function run(photo, std, summary) {
  const w = photo.width;
  const h = photo.height;
  const rgba = photo.rgba;
  const out = std.u8(w * h);
  for (let y = 25; y < h; y++) {
    for (let x = 24; x < w; x++) {
      const i = y * w + x;
      const p = i * 4;
      if (rgba[p + 2] - rgba[p] >= 60) {
        out[i] = 255;
      }
    }
  }
  return out;
}
`.trim();

const POSITIVE_CLI_EXPECTED = {
  mustCoverBoxes: [{ x: 25, y: 27, width: 6, height: 4 }],
  mustStayClearBoxes: [{ x: 2, y: 2, width: 20, height: 20 }],
};

describe('capability-author CLI and Node sandbox integration', () => {
  it('runs the CLI over a folder of PNGs with family splitting, prints one line per attempt and proof path, and writes a verifiable saved proof', async () => {
    const work = await mkdtemp(join(tmpdir(), 'gimpshop-capauthor-cli-'));
    try {
      const photosDir = join(work, 'photos');
      await mkdir(photosDir, { recursive: true });

      const files = [
        { name: '01-badge.png', layout: 0, badge: true },
        { name: '02-clean.png', layout: 1, badge: false },
        { name: '03-badge.png', layout: 2, badge: true },
        { name: '04-clean.png', layout: 3, badge: false },
        { name: '05-badge.png', layout: 4, badge: true },
        { name: '06-clean.png', layout: 5, badge: false },
      ];
      for (const f of files) {
        const buf = makePngBuffer(32, 32, (rgba) => drawDistinctBadgePhoto(rgba, 32, 32, f.layout, f.badge));
        await writeFile(join(photosDir, f.name), buf);
      }

      const candidatesPath = join(work, 'candidates.json');
      await writeFile(
        candidatesPath,
        JSON.stringify({
          candidates: [
            { source: 'function run(photo, std, summary) { fetch("http://localhost"); return std.u8(photo.width * photo.height); }' },
            { source: GOOD_BADGE_SOURCE },
          ],
        }),
        'utf8',
      );

      const expectedByFile: Record<string, typeof POSITIVE_CLI_EXPECTED | { expectEmpty: true }> = {};
      for (const f of files) {
        expectedByFile[f.name] = f.badge ? POSITIVE_CLI_EXPECTED : { expectEmpty: true };
      }

      const taskPath = join(work, 'task.json');
      await writeFile(
        taskPath,
        JSON.stringify({
          kind: 'mask',
          sentence: 'Mask the blue badge in the bottom-right corner while keeping the grey product clear.',
          capabilityId: 'cap-cli-blue-badge',
          name: 'Ignore Blue Badge',
          regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
          sampleCount: 3,
          maxAttempts: 4,
          expectedByFile,
        }),
        'utf8',
      );

      const outDir = join(work, 'out');
      await mkdir(outDir, { recursive: true });
      const outPath = join(outDir, 'proof.json');
      const stdoutLines: string[] = [];
      const stderrLines: string[] = [];

      const res = await runCapabilityAuthorCli(
        ['--photos', photosDir, '--candidates', candidatesPath, '--task', taskPath, '--out', outPath],
        {
          stdout: (line) => stdoutLines.push(line),
          stderr: (line) => stderrLines.push(line),
        },
      );

      expect(stderrLines).toEqual([]);
      expect(res.exitCode).toBe(0);
      expect(res.authoring?.status).toBe('proven');
      expect(res.authoring?.proof.distinctHeldOut).toBeGreaterThanOrEqual(CAPABILITY_MIN_HELD_OUT_PHOTOS);
      expect(res.proofPath).not.toBeNull();
      expect(stdoutLines).toHaveLength(3);
      expect(stdoutLines[0]).toMatch(/^attempt 1\/4: refused /);
      expect(stdoutLines[1]).toMatch(/^attempt 2\/4: proven /);
      expect(stdoutLines[2]).toBe(`proof: ${res.proofPath}`);

      const rawProof = await readFile(res.proofPath!, 'utf8');
      const saved = parseSavedCapabilityJson(rawProof);
      expect(saved).not.toBeNull();

      // Reconstruct the exact split entries with expected answers for verification.
      const byId = new Map<string, CapabilityAuthoringSample>();
      for (const f of files) {
        const raw = await readFile(join(photosDir, f.name));
        const dec = decodeSource(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
        expect(dec.ok).toBe(true);
        if (!dec.ok) throw new Error(dec.reason);
        byId.set(f.name, {
          photo: { id: f.name, width: dec.source.width, height: dec.source.height, rgba: dec.source.rgba },
          expected: f.badge
            ? { kind: 'mask', ...POSITIVE_CLI_EXPECTED }
            : { kind: 'mask', expectEmpty: true },
        });
      }
      const samples = saved!.proof.samples.map((r) => byId.get(r.photoId)!);
      const heldOut = saved!.proof.heldOut.map((r) => byId.get(r.photoId)!);

      const verified = await verifyCapabilityProof(
        saved!,
        { samples, heldOut },
        {
          kind: 'mask',
          sentence: 'Mask the blue badge in the bottom-right corner while keeping the grey product clear.',
          capabilityId: 'cap-cli-blue-badge',
          name: 'Ignore Blue Badge',
          regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
        },
        { openSandbox: (def) => openNodeCapabilitySandbox(def) },
      );
      expect(verified.status).toBe('valid');
      expect(verified.valid).toBe(true);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  it('refuses fuel-exhausting and wall-clock-exceeding attempts in the real Node child sandbox and proves a later attempt', async () => {
    const makePhoto = (id: string, layout: number, badge: boolean): CapabilityNamedPhoto => {
      const rgba = new Uint8Array(32 * 32 * 4).fill(255);
      drawDistinctBadgePhoto(rgba, 32, 32, layout, badge);
      return { id, width: 32, height: 32, rgba };
    };

    const samples: CapabilityAuthoringSample[] = [
      { photo: makePhoto('s1', 0, true), expected: { kind: 'mask', ...POSITIVE_CLI_EXPECTED } },
      { photo: makePhoto('s2', 1, false), expected: { kind: 'mask', expectEmpty: true } },
    ];
    const heldOut: CapabilityAuthoringSample[] = [
      { photo: makePhoto('h1', 2, true), expected: { kind: 'mask', ...POSITIVE_CLI_EXPECTED } },
      { photo: makePhoto('h2', 3, false), expected: { kind: 'mask', expectEmpty: true } },
      { photo: makePhoto('h3', 4, true), expected: { kind: 'mask', ...POSITIVE_CLI_EXPECTED } },
    ];

    const fuelExhaustSource = `
function run(photo, std, summary) {
  let k = 0;
  while (1 === 1) {
    k = (k + 1) | 0;
  }
  return std.u8(photo.width * photo.height);
}
`.trim();

    const slowTimeoutSource = `
function run(photo, std, summary) {
  let acc = 1;
  for (let i = 1; i < 20000000; i++) {
    acc = std.imul(acc ^ i, 2654435761);
    acc = acc + std.floor(std.sqrt(i));
  }
  const m = std.u8(photo.width * photo.height);
  m[0] = acc & 0;
  return m;
}
`.trim();

    const seenCodes: Array<string | undefined> = [];
    const result = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask the blue corner badge while keeping the product clear.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples,
      heldOut,
      limits: {
        maxAttempts: 4,
        maxFuel: 5_000_000,
        maxMilliseconds: 20,
      },
      openSandbox: (def) => openNodeCapabilitySandbox(def),
      author: async (req) => {
        seenCodes.push(req.previousAttempt?.runtimeError?.code);
        if (req.attempt === 1) return { source: fuelExhaustSource };
        if (req.attempt === 2) return { source: slowTimeoutSource };
        return { source: GOOD_BADGE_SOURCE };
      },
    });

    expect(result.status).toBe('proven');
    expect(result.proof.attemptsUsed).toBe(3);
    expect(result.attempts.map((a) => a.outcome)).toEqual(['refused', 'refused', 'proven']);
    expect(['capability-fuel-exhausted', 'capability-deadline-exceeded']).toContain(seenCodes[1]);
    expect(['capability-fuel-exhausted', 'capability-deadline-exceeded']).toContain(seenCodes[2]);
  });

  it('exits 1 and prints held-out-failed when a CLI candidate overfits samples and fails held-out', async () => {
    const work = await mkdtemp(join(tmpdir(), 'gimpshop-capauthor-heldout-'));
    try {
      const photosDir = join(work, 'photos');
      await mkdir(photosDir, { recursive: true });
      // 1 positive sample + 3 held-out (2 positives + 1 negative): blind filler passes positive sample, fails negative held-out.
      await writeFile(join(photosDir, '01-badge.png'), makePngBuffer(32, 32, (r) => drawDistinctBadgePhoto(r, 32, 32, 0, true)));
      await writeFile(join(photosDir, '02-badge.png'), makePngBuffer(32, 32, (r) => drawDistinctBadgePhoto(r, 32, 32, 2, true)));
      await writeFile(join(photosDir, '03-clean.png'), makePngBuffer(32, 32, (r) => drawDistinctBadgePhoto(r, 32, 32, 3, false)));
      await writeFile(join(photosDir, '04-badge.png'), makePngBuffer(32, 32, (r) => drawDistinctBadgePhoto(r, 32, 32, 4, true)));

      const blindFiller = `
function run(photo, std, summary) {
  const w = photo.width;
  const h = photo.height;
  const out = std.u8(w * h);
  for (let y = 27; y < 31; y++) {
    for (let x = 25; x < 31; x++) {
      out[y * w + x] = 255;
    }
  }
  return out;
}
`.trim();
      const candidatesPath = join(work, 'candidates.json');
      await writeFile(candidatesPath, JSON.stringify([blindFiller]), 'utf8');
      const taskPath = join(work, 'task.json');
      await writeFile(
        taskPath,
        JSON.stringify({
          kind: 'mask',
          sentence: 'Mask only blue corner badges.',
          regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
          sampleCount: 1,
          maxAttempts: 3,
          expectedByFile: {
            '01-badge.png': POSITIVE_CLI_EXPECTED,
            '02-badge.png': POSITIVE_CLI_EXPECTED,
            '03-clean.png': { expectEmpty: true },
            '04-badge.png': POSITIVE_CLI_EXPECTED,
          },
        }),
        'utf8',
      );
      const outDir = join(work, 'out');
      await mkdir(outDir, { recursive: true });
      const outPath = join(outDir, 'unproven.json');
      const stdoutLines: string[] = [];
      const res = await runCapabilityAuthorCli(
        ['--photos', photosDir, '--candidates', candidatesPath, '--task', taskPath, '--out', outPath],
        { stdout: (l) => stdoutLines.push(l), stderr: () => {} },
      );

      expect(res.exitCode).toBe(1);
      expect(res.authoring?.status).toBe('not-proven');
      expect(res.authoring?.proof.attemptsUsed).toBe(1);
      expect(stdoutLines).toHaveLength(2);
      expect(stdoutLines[0]).toMatch(/^attempt 1\/3: held-out-failed /);
      expect(stdoutLines[1]).toBe(`proof: ${res.proofPath}`);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  it('enforces CLI file read/write boundaries: refuses --out inside --photos, refuses referenceMaskPng outside input folder (or symlink escape), and refuses existing files or symlinks at --out', async () => {
    const work = await mkdtemp(join(tmpdir(), 'gimpshop-capauthor-boundary-'));
    try {
      const photosDir = join(work, 'photos');
      const outDir = join(work, 'out');
      await mkdir(photosDir, { recursive: true });
      await mkdir(outDir, { recursive: true });

      const pngBuf = makePngBuffer(32, 32, (r) => drawDistinctBadgePhoto(r, 32, 32, 0, true));
      const p1 = join(photosDir, '01-a.png');
      await writeFile(p1, pngBuf);
      await writeFile(join(photosDir, '02-b.png'), makePngBuffer(32, 32, (r) => drawDistinctBadgePhoto(r, 32, 32, 1, false)));
      await writeFile(join(photosDir, '03-c.png'), makePngBuffer(32, 32, (r) => drawDistinctBadgePhoto(r, 32, 32, 2, true)));
      await writeFile(join(photosDir, '04-d.png'), makePngBuffer(32, 32, (r) => drawDistinctBadgePhoto(r, 32, 32, 3, false)));
      await writeFile(join(photosDir, '05-e.png'), makePngBuffer(32, 32, (r) => drawDistinctBadgePhoto(r, 32, 32, 4, true)));

      const candidatesPath = join(work, 'candidates.json');
      await writeFile(candidatesPath, JSON.stringify([GOOD_BADGE_SOURCE]), 'utf8');

      const validTask = {
        kind: 'mask',
        sentence: 'Mask blue badge.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
        sampleCount: 2,
        expectedByFile: {
          '01-a.png': POSITIVE_CLI_EXPECTED,
          '02-b.png': { expectEmpty: true },
          '03-c.png': POSITIVE_CLI_EXPECTED,
          '04-d.png': { expectEmpty: true },
          '05-e.png': POSITIVE_CLI_EXPECTED,
        },
      };
      const taskOk = join(work, 'task-ok.json');
      await writeFile(taskOk, JSON.stringify(validTask), 'utf8');

      // 1. --out inside --photos is refused.
      const stderrInside: string[] = [];
      const resInside = await runCapabilityAuthorCli(
        ['--photos', photosDir, '--candidates', candidatesPath, '--task', taskOk, '--out', join(photosDir, 'proof.json')],
        { stdout: () => {}, stderr: (l) => stderrInside.push(l) },
      );
      expect(resInside.exitCode).toBe(1);
      expect(stderrInside.join('\n')).toContain('outside the input photos directory');

      // 2. Absolute referenceMaskPng outside photosDir is refused.
      const outsideMask = join(work, 'outside-mask.png');
      await writeFile(outsideMask, makePngBuffer(32, 32, () => {}));
      const taskOutsideAbs = join(work, 'task-outside-abs.json');
      await writeFile(
        taskOutsideAbs,
        JSON.stringify({
          ...validTask,
          expectedByFile: {
            ...validTask.expectedByFile,
            '01-a.png': { referenceMaskPng: outsideMask },
          },
        }),
        'utf8',
      );
      const resOutsideAbs = await runCapabilityAuthorCli(
        ['--photos', photosDir, '--candidates', candidatesPath, '--task', taskOutsideAbs, '--out', join(outDir, 'p-abs.json')],
        { stdout: () => {}, stderr: () => {} },
      );
      expect(resOutsideAbs.exitCode).toBe(1);

      // 3. Relative parent-traversal referenceMaskPng escaping photosDir is refused.
      const taskOutsideRel = join(work, 'task-outside-rel.json');
      await writeFile(
        taskOutsideRel,
        JSON.stringify({
          ...validTask,
          expectedByFile: {
            ...validTask.expectedByFile,
            '01-a.png': { referenceMaskPng: '../outside-mask.png' },
          },
        }),
        'utf8',
      );
      const resOutsideRel = await runCapabilityAuthorCli(
        ['--photos', photosDir, '--candidates', candidatesPath, '--task', taskOutsideRel, '--out', join(outDir, 'p-rel.json')],
        { stdout: () => {}, stderr: () => {} },
      );
      expect(resOutsideRel.exitCode).toBe(1);

      // 3b. Symlink inside photosDir pointing outside photosDir as referenceMaskPng is ALSO refused.
      const escapedLink = join(photosDir, 'mask-escape-link.png');
      await symlink(outsideMask, escapedLink);
      const taskOutsideLink = join(work, 'task-outside-link.json');
      await writeFile(
        taskOutsideLink,
        JSON.stringify({
          ...validTask,
          expectedByFile: {
            ...validTask.expectedByFile,
            '01-a.png': { referenceMaskPng: 'mask-escape-link.png' },
          },
        }),
        'utf8',
      );
      const resOutsideLink = await runCapabilityAuthorCli(
        ['--photos', photosDir, '--candidates', candidatesPath, '--task', taskOutsideLink, '--out', join(outDir, 'p-link.json')],
        { stdout: () => {}, stderr: () => {} },
      );
      expect(resOutsideLink.exitCode).toBe(1);
      await rm(escapedLink);

      // 4. Symlink at --out pointing to an input PNG is refused and NEVER overwrites the PNG.
      const outLink = join(outDir, 'symlink-proof.json');
      await symlink(p1, outLink);
      const resLink = await runCapabilityAuthorCli(
        ['--photos', photosDir, '--candidates', candidatesPath, '--task', taskOk, '--out', outLink],
        { stdout: () => {}, stderr: () => {} },
      );
      expect(resLink.exitCode).toBe(1);
      expect((await readFile(p1)).equals(pngBuf)).toBe(true);

      // 5. Dangling symlink at --out is also refused (exclusive create fails on links even if target does not exist).
      const danglingTarget = join(outDir, 'nonexistent-target.json');
      const danglingLink = join(outDir, 'dangling-proof.json');
      await symlink(danglingTarget, danglingLink);
      const resDangling = await runCapabilityAuthorCli(
        ['--photos', photosDir, '--candidates', candidatesPath, '--task', taskOk, '--out', danglingLink],
        { stdout: () => {}, stderr: () => {} },
      );
      expect(resDangling.exitCode).toBe(1);
      expect(existsSync(danglingTarget)).toBe(false);

      // 6. Existing regular file at --out is refused (exclusive create never overwrites).
      const existingOut = join(outDir, 'existing.json');
      await writeFile(existingOut, '{"keep":true}\n', 'utf8');
      const resExisting = await runCapabilityAuthorCli(
        ['--photos', photosDir, '--candidates', candidatesPath, '--task', taskOk, '--out', existingOut],
        { stdout: () => {}, stderr: () => {} },
      );
      expect(resExisting.exitCode).toBe(1);
      expect(await readFile(existingOut, 'utf8')).toBe('{"keep":true}\n');

      // 7. Non-existent output directory is refused and NEVER created (script creates no directories).
      const missingDir = join(work, 'must-not-be-created');
      const resMissingDir = await runCapabilityAuthorCli(
        ['--photos', photosDir, '--candidates', candidatesPath, '--task', taskOk, '--out', join(missingDir, 'proof.json')],
        { stdout: () => {}, stderr: () => {} },
      );
      expect(resMissingDir.exitCode).toBe(1);
      expect(existsSync(missingDir)).toBe(false);

      // 8. Symlink output directory (even pointing outside --photos) is refused and creates nothing.
      const outDirLink = join(work, 'out-link');
      await symlink(outDir, outDirLink);
      const resOutDirLink = await runCapabilityAuthorCli(
        ['--photos', photosDir, '--candidates', candidatesPath, '--task', taskOk, '--out', join(outDirLink, 'via-link.json')],
        { stdout: () => {}, stderr: () => {} },
      );
      expect(resOutDirLink.exitCode).toBe(1);
      expect(existsSync(join(outDir, 'via-link.json'))).toBe(false);

      // 9. Symlink output parent pointing inside --photos with a non-existent child subdir is refused
      // AND creates ZERO directories inside --photos.
      const linkToPhotos = join(work, 'link-to-photos');
      await symlink(photosDir, linkToPhotos);
      const resLinkIntoPhotos = await runCapabilityAuthorCli(
        ['--photos', photosDir, '--candidates', candidatesPath, '--task', taskOk, '--out', join(linkToPhotos, 'sneaky-dir', 'proof.json')],
        { stdout: () => {}, stderr: () => {} },
      );
      expect(resLinkIntoPhotos.exitCode).toBe(1);
      expect(existsSync(join(photosDir, 'sneaky-dir'))).toBe(false);

      // 10. --task and --candidates named on the command line may live anywhere outside --photos,
      // and script help explicitly documents this boundary.
      expect(CAPABILITY_AUTHOR_HELP).toContain('--candidates, --task');
      expect(CAPABILITY_AUTHOR_HELP).toContain('creates no directories');
      const externalConfigDir = await mkdtemp(join(tmpdir(), 'gimpshop-capauthor-extcfg-'));
      try {
        const extTask = join(externalConfigDir, 'external-task.json');
        const extCandidates = join(externalConfigDir, 'external-candidates.json');
        await writeFile(extTask, JSON.stringify(validTask), 'utf8');
        await writeFile(extCandidates, JSON.stringify([GOOD_BADGE_SOURCE]), 'utf8');
        const resExternalCfg = await runCapabilityAuthorCli(
          ['--photos', photosDir, '--candidates', extCandidates, '--task', extTask, '--out', join(outDir, 'ext-ok.json')],
          { stdout: () => {}, stderr: () => {} },
        );
        expect(resExternalCfg.exitCode).toBe(0);
        expect(resExternalCfg.authoring?.status).toBe('proven');
      } finally {
        await rm(externalConfigDir, { recursive: true, force: true });
      }
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });
});

/**
 * Real-photo authoring tests on the owner's SMB shop catalogue under the strict standard:
 * - Deterministic whole-family split (96 x 96 grayscale correlation >= 0.90 and exact digests kept together)
 * - Tight clear regions over the mailbox doors and full required coverage (so sloppy expanded masks fail)
 * - Disjoint splits, >= 3 distinct held-out photos, >= 1 distinct held-out positive and >= 1 negative.
 */
describe.skipIf(!HAS_SMB_FIXTURES)('capability authoring on real SMB shop photos', () => {
  async function loadSortedMailboxPhotos(): Promise<{
    readonly raw: readonly CapabilityNamedPhoto[];
    readonly unique: readonly CapabilityNamedPhoto[];
  }> {
    const files = (await readdir(SMB_MAILBOXES_DIR))
      .filter((name) => /\.(jpe?g|png)$/iu.test(name))
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const raw: CapabilityNamedPhoto[] = [];
    const unique: CapabilityNamedPhoto[] = [];
    const seenDigests = new Set<string>();
    for (const file of files) {
      const bytes = await readFile(join(SMB_MAILBOXES_DIR, file));
      const dec = decodeSource(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      if (!dec.ok) throw new Error(`Failed to decode SMB photo '${file}': ${dec.reason}`);
      const photo: CapabilityNamedPhoto = Object.freeze({
        id: file,
        width: dec.source.width,
        height: dec.source.height,
        rgba: dec.source.rgba,
      });
      raw.push(photo);
      const digest = computeCapabilityPhotoDigest(photo);
      if (!seenDigests.has(digest)) {
        seenDigests.add(digest);
        unique.push(photo);
      }
    }
    return Object.freeze({
      raw: Object.freeze(raw),
      unique: Object.freeze(unique),
    });
  }

  /**
   * Strict ground-truth helper for the `MAILBOXES` bottom-right corner mark:
   * builds an independent pixel-level reference mask over the isolated bottom-right dark corner
   * ink (so `minIoU >= 0.70`, `minCoverRequired >= 0.85`, `minClearRequired >= 0.98` all apply)
   * AND explicit clear boxes covering the mailbox doors above and to the left of the corner mark.
   */
  function buildStrictCornerMarkExpectation(photo: CapabilityNamedPhoto): CapabilityAuthoringSample {
    const { width, height, rgba, id } = photo;
    const noRepeatedCornerMark = id.startsWith('04-')
      || id.startsWith('11-')
      || id.startsWith('39-')
      || id.startsWith('40-');
    if (noRepeatedCornerMark) {
      return { photo, expected: { kind: 'mask', expectEmpty: true } };
    }

    // Extract tight bounding box of dark corner ink inside bottom-right trademark band (x >= 72%, y >= 93.5%)
    // so the pedestal base in photo 43 (which extends to x=700, y=920) is protected as clear product, not cover.
    const xStart = Math.floor(width * 0.72);
    const yStart = Math.floor(height * 0.935);
    let minX = width;
    let maxX = -1;
    let minY = height;
    let maxY = -1;
    let inkPx = 0;
    for (let y = yStart; y < height; y += 1) {
      for (let x = xStart; x < width; x += 1) {
        const p = (y * width + x) * 4;
        if (rgba[p]! < 200 || rgba[p + 1]! < 200 || rgba[p + 2]! < 200) {
          inkPx += 1;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (inkPx < 100 || maxX < minX || maxY < minY) {
      return { photo, expected: { kind: 'mask', expectEmpty: true } };
    }

    const coverBox: CapabilityMaskBox = {
      x: minX,
      y: minY,
      width: maxX - minX + 1,
      height: maxY - minY + 1,
    };

    // Per-tile 36x36 clear boxes over every non-white product surface outside the corner mark's
    // near-cover safety zone (covering the pedestal base of mailbox 43 and every mailbox body),
    // plus a top-left studio corner box so even ultra-light products carry clear boxes.
    const margin = CAPABILITY_MASK_NEAR_COVER_MARGIN_PX;
    const gx0 = Math.max(0, coverBox.x - margin);
    const gy0 = Math.max(0, coverBox.y - margin);
    const gx1 = Math.min(width, coverBox.x + coverBox.width + margin);
    const gy1 = Math.min(height, coverBox.y + coverBox.height + margin);
    const clearBoxes: CapabilityMaskBox[] = [
      { x: 0, y: 0, width: Math.floor(width * 0.12), height: Math.floor(height * 0.12) },
    ];
    const tile = 36;
    for (let ty = 0; ty + tile <= height; ty += tile) {
      for (let tx = 0; tx + tile <= width; tx += tile) {
        if (tx + tile > gx0 && tx < gx1 && ty + tile > gy0 && ty < gy1) continue;
        let productPx = 0;
        for (let y = ty; y < ty + tile; y += 1) {
          const rowOff = y * width;
          for (let x = tx; x < tx + tile; x += 1) {
            const p = (rowOff + x) * 4;
            if (rgba[p]! < 235 || rgba[p + 1]! < 235 || rgba[p + 2]! < 235) {
              productPx += 1;
            }
          }
        }
        if (productPx >= tile * tile * 0.5) {
          clearBoxes.push({ x: tx, y: ty, width: tile, height: tile });
        }
      }
    }

    return {
      photo,
      expected: {
        kind: 'mask',
        mustCoverBoxes: [coverBox],
        mustStayClearBoxes: clearBoxes,
      },
    };
  }

  /**
   * Strict ground-truth helper for the red promotional overlay text (`02`, `03`, `04`, `38`, `39`):
   * extracts horizontally merged 4x4 coral-red stroke runs (`mustCoverBoxes`, including shaded red
   * strokes over dark bronze mailboxes) PLUS tight 24x24 clear boxes directly over clean non-white
   * mailbox-door surfaces outside the text drop-shadow halo and studio corners.
   */
  function buildStrictRedOverlayExpectation(photo: CapabilityNamedPhoto): CapabilityAuthoringSample {
    const { width, height, rgba, id } = photo;
    const isRedOverlay = id.startsWith('02-')
      || id.startsWith('03-')
      || id.startsWith('04-')
      || id.startsWith('38-')
      || id.startsWith('39-');
    if (!isRedOverlay) {
      return { photo, expected: { kind: 'mask', expectEmpty: true } };
    }

    const isCoralRed = (r: number, g: number, b: number): boolean =>
      r >= 132 && r - g >= 40 && r - b >= 45 && g - b <= 20 && b - g <= 14;

    // 1. Mark 4x4 grid cells solidly inside coral-red text strokes and merge adjacent cells per row.
    const cell = 4;
    const cols = Math.floor(width / cell);
    const rows = Math.floor(height / cell);
    const grid = new Uint8Array(cols * rows);
    for (let gy = 0; gy < rows; gy += 1) {
      for (let gx = 0; gx < cols; gx += 1) {
        let redPx = 0;
        for (let dy = 0; dy < cell; dy += 1) {
          const rowOff = (gy * cell + dy) * width + gx * cell;
          for (let dx = 0; dx < cell; dx += 1) {
            const p = (rowOff + dx) * 4;
            if (isCoralRed(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!)) {
              redPx += 1;
            }
          }
        }
        if (redPx >= 10) {
          grid[gy * cols + gx] = 1;
        }
      }
    }

    // Keep connected stroke components of >= 10 cells (>= 160 px) so every real red text glyph is covered.
    const visited = new Uint8Array(cols * rows);
    const keep = new Uint8Array(cols * rows);
    const queue = new Int32Array(cols * rows);
    for (let start = 0; start < cols * rows; start += 1) {
      if (grid[start] === 0 || visited[start] !== 0) continue;
      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      visited[start] = 1;
      while (head < tail) {
        const cur = queue[head++]!;
        const cx = cur % cols;
        const cy = (cur - cx) / cols;
        if (cx > 0 && grid[cur - 1] === 1 && visited[cur - 1] === 0) { visited[cur - 1] = 1; queue[tail++] = cur - 1; }
        if (cx + 1 < cols && grid[cur + 1] === 1 && visited[cur + 1] === 0) { visited[cur + 1] = 1; queue[tail++] = cur + 1; }
        if (cy > 0 && grid[cur - cols] === 1 && visited[cur - cols] === 0) { visited[cur - cols] = 1; queue[tail++] = cur - cols; }
        if (cy + 1 < rows && grid[cur + cols] === 1 && visited[cur + cols] === 0) { visited[cur + cols] = 1; queue[tail++] = cur + cols; }
      }
      if (tail >= 10) {
        for (let i = 0; i < tail; i += 1) {
          keep[queue[i]!] = 1;
        }
      }
    }

    const coverBoxes: CapabilityMaskBox[] = [];
    for (let gy = 0; gy < rows; gy += 1) {
      let runStart = -1;
      for (let gx = 0; gx <= cols; gx += 1) {
        const on = gx < cols && keep[gy * cols + gx] === 1;
        if (on && runStart < 0) {
          runStart = gx;
        } else if (!on && runStart >= 0) {
          coverBoxes.push({
            x: runStart * cell,
            y: gy * cell,
            width: (gx - runStart) * cell,
            height: cell,
          });
          runStart = -1;
        }
      }
    }

    // 2. Collect tight 24x24 clear boxes directly over clean mailbox-door surfaces (non-white product
    // pixels with zero red ink within a 16 px drop-shadow halo) plus clean studio corners.
    const clearBoxes: CapabilityMaskBox[] = [
      { x: 0, y: 0, width: Math.floor(width * 0.12), height: Math.floor(height * 0.12) },
    ];
    const clearTile = 24;
    const halo = 16;
    for (let ty = Math.floor(height * 0.06); ty + clearTile <= Math.floor(height * 0.88); ty += clearTile) {
      for (let tx = Math.floor(width * 0.04); tx + clearTile <= Math.floor(width * 0.96); tx += clearTile) {
        let doorPx = 0;
        let hasNearbyRed = false;
        const y0 = Math.max(0, ty - halo);
        const y1 = Math.min(height, ty + clearTile + halo);
        const x0 = Math.max(0, tx - halo);
        const x1 = Math.min(width, tx + clearTile + halo);
        for (let y = y0; y < y1 && !hasNearbyRed; y += 1) {
          for (let x = x0; x < x1; x += 1) {
            const p = (y * width + x) * 4;
            const r = rgba[p]!;
            const g = rgba[p + 1]!;
            const b = rgba[p + 2]!;
            if (r >= 132 && r - g >= 28 && r - b >= 28) {
              hasNearbyRed = true;
              break;
            }
            if (y >= ty && y < ty + clearTile && x >= tx && x < tx + clearTile && (r < 235 || g < 235 || b < 235)) {
              doorPx += 1;
            }
          }
        }
        if (!hasNearbyRed && doorPx >= clearTile * clearTile * 0.75) {
          clearBoxes.push({ x: tx, y: ty, width: clearTile, height: clearTile });
        }
      }
    }

    return {
      photo,
      expected: {
        kind: 'mask',
        mustCoverBoxes: coverBoxes,
        mustStayClearBoxes: clearBoxes,
      },
    };
  }

  it('authors and proves the corner-logo capability on real SMB mailbox photos under per-box clear scoring and maskMustStayNearCover, and rejects a 36x36 pedestal patch on mailbox 43', async () => {
    const { raw, unique: photos } = await loadSortedMailboxPhotos();
    expect(raw.length).toBeGreaterThanOrEqual(10);
    expect(raw.length).toBeGreaterThan(photos.length); // 12 and 26 share identical raster bytes

    // Confirm passing the un-deduplicated raw catalogue (which contains exact duplicate 12 & 26)
    // is refused before any author call.
    const rawSplit = splitItemsByFamily(
      raw.map((photo) => ({ ...buildStrictCornerMarkExpectation(photo), photoDigest: computeCapabilityPhotoDigest(photo) })),
      { minHeldOut: CAPABILITY_MIN_HELD_OUT_PHOTOS, classifyPolarity: (item) => classifyExpectedPolarity(item.expected) },
    );
    let rawDupAuthorCalls = 0;
    const rawDupRefused = await authorCapability({
      task: {
        kind: 'mask',
        sentence: CORNER_LOGO_CAPABILITY.description,
        regionBound: CORNER_LOGO_CAPABILITY.regionBound,
        maskMustStayNearCover: true,
      },
      samples: rawSplit.samples.map((e) => ({ photo: e.photo, expected: e.expected })),
      heldOut: rawSplit.heldOut.map((e) => ({ photo: e.photo, expected: e.expected })),
      openSandbox: (def) => openNodeCapabilitySandbox(def),
      author: async () => {
        rawDupAuthorCalls += 1;
        return { source: CORNER_LOGO_CAPABILITY.source, setReducerSource: CORNER_LOGO_CAPABILITY.setReducerSource };
      },
    });
    expect(rawDupRefused.status).toBe('refused');
    expect(rawDupAuthorCalls).toBe(0);

    const all = photos.map((photo) => ({
      ...buildStrictCornerMarkExpectation(photo),
      photoDigest: computeCapabilityPhotoDigest(photo),
    }));
    const split = splitItemsByFamily(all, {
      minHeldOut: CAPABILITY_MIN_HELD_OUT_PHOTOS,
      classifyPolarity: (item) => classifyExpectedPolarity(item.expected),
    });
    const samples: CapabilityAuthoringSample[] = split.samples.map((e) => ({ photo: e.photo, expected: e.expected }));
    const heldOut: CapabilityAuthoringSample[] = split.heldOut.map((e) => ({ photo: e.photo, expected: e.expected }));
    const expectedHeldOutFamilies = clusterPhotosIntoFamilies(
      heldOut.map((h) => ({ photo: h.photo, photoDigest: computeCapabilityPhotoDigest(h.photo) })),
    ).length;

    // Reviewer construction #1: adding a 36x36 patch on the pedestal of held-out mailbox 43 inside
    // a clear box MUST fail BOTH per-box clear scoring (even without maskMustStayNearCover) AND maskMustStayNearCover.
    const mailbox43 = heldOut.find((h) => h.photo.id.startsWith('43-')) ?? all.find((h) => h.photo.id.startsWith('43-'))!;
    const exp43 = mailbox43.expected as Extract<CapabilityAuthoringSample['expected'], { kind: 'mask' }>;
    const pedestalClearBox = exp43.mustStayClearBoxes!.find((b) => b.width === 36 && b.height === 36 && b.y >= 700);
    expect(pedestalClearBox).toBeDefined();

    // Run the real corner-logo capability on mailbox 43 and paint the 36x36 pedestal patch on top of its actual output.
    const edge = CAPABILITY_SET_REDUCTION_EDGE;
    const stacked = new Uint8Array(samples.length * edge * edge * 4);
    for (let i = 0; i < samples.length; i += 1) {
      const p = samples[i]!.photo;
      stacked.set(resampleRgba8Deterministic(p.rgba, p.width, p.height, edge, edge), i * edge * edge * 4);
    }
    const probeSession = await openNodeCapabilitySandbox(CORNER_LOGO_CAPABILITY);
    let actualMask43: Uint8Array;
    try {
      const reduced = await probeSession.reduceSet({ count: samples.length, width: edge, height: edge, rgba: stacked });
      const exec43 = await probeSession.executePhoto(mailbox43.photo, reduced.summary);
      if (exec43.result.kind !== 'exclusion-mask') throw new Error('Expected exclusion-mask');
      actualMask43 = exec43.result.mask.slice();
    } finally {
      await probeSession.close();
    }
    const cleanScore43 = scoreMaskAgainstExpected(actualMask43, mailbox43.photo.width, mailbox43.photo.height, exp43, undefined, true, true);
    expect(cleanScore43.passed).toBe(true);

    const patched43 = actualMask43.slice();
    for (let y = pedestalClearBox!.y; y < pedestalClearBox!.y + pedestalClearBox!.height; y += 1) {
      for (let x = pedestalClearBox!.x; x < pedestalClearBox!.x + pedestalClearBox!.width; x += 1) {
        patched43[y * mailbox43.photo.width + x] = 255;
      }
    }
    const patchedScorePerBoxOnly = scoreMaskAgainstExpected(
      patched43,
      mailbox43.photo.width,
      mailbox43.photo.height,
      exp43,
      undefined,
      true,
      false,
    );
    expect(patchedScorePerBoxOnly.passed).toBe(false);
    expect(patchedScorePerBoxOnly.clearRequired).toBe(0);
    expect(patchedScorePerBoxOnly.failureReason).toContain('clear-box-below-bar');
    const patchedScoreNearCover = scoreMaskAgainstExpected(
      patched43,
      mailbox43.photo.width,
      mailbox43.photo.height,
      exp43,
      undefined,
      true,
      true,
    );
    expect(patchedScoreNearCover.passed).toBe(false);
    expect(patchedScoreNearCover.failureReason).toContain('mask-outside-near-cover');

    const cornerTask = {
      kind: 'mask' as const,
      sentence: CORNER_LOGO_CAPABILITY.description,
      capabilityId: CORNER_LOGO_CAPABILITY.capabilityId,
      name: CORNER_LOGO_CAPABILITY.name,
      useSetSummary: true,
      regionBound: CORNER_LOGO_CAPABILITY.regionBound,
      maskMustStayNearCover: true,
    };

    const authored = await authorCapability({
      task: cornerTask,
      samples,
      heldOut,
      limits: {
        maxAttempts: 4,
        maxCodeBytes: CORNER_LOGO_CAPABILITY.limits.maxCodeBytes,
        maxMemoryBytes: CORNER_LOGO_CAPABILITY.limits.maxMemoryBytes,
        maxFuel: CORNER_LOGO_CAPABILITY.limits.maxFuel,
        maxMilliseconds: CORNER_LOGO_CAPABILITY.limits.maxMilliseconds,
      },
      openSandbox: (def) => openNodeCapabilitySandbox(def),
      author: async (req) => {
        if (req.attempt === 1) {
          return {
            source: 'function run(photo, std, summary) { return std.u8(photo.width * photo.height); }',
            setReducerSource: 'function reduceSet(rasters, std) { return std.u8(4); }',
          };
        }
        return {
          source: CORNER_LOGO_CAPABILITY.source,
          setReducerSource: CORNER_LOGO_CAPABILITY.setReducerSource,
        };
      },
    });

    expect(authored.status).toBe('proven');
    expect(authored.proof.attemptsUsed).toBe(2);
    expect(authored.saved).not.toBeNull();
    expect(authored.proof.maskMustStayNearCover).toBe(true);
    expect(authored.proof.distinctHeldOut).toBe(expectedHeldOutFamilies);
    expect(authored.proof.distinctHeldOut).toBeGreaterThanOrEqual(CAPABILITY_MIN_HELD_OUT_PHOTOS);
    expect(authored.proof.heldOut.every((r) => r.passed && r.lookAlike === false)).toBe(true);

    const verified = await verifyCapabilityProof(
      authored.saved!,
      { samples, heldOut },
      cornerTask,
      { openSandbox: (def) => openNodeCapabilitySandbox(def), limits: CORNER_LOGO_CAPABILITY.limits },
    );
    expect(verified.status).toBe('valid');
    expect(verified.valid).toBe(true);
  }, 60_000);

  it('authors and proves the red-overlay-text capability on real SMB mailbox photos under per-box clear scoring and maskMustStayNearCover, and rejects protected-tile patches on 04, 38, and 39', async () => {
    const { unique: photos } = await loadSortedMailboxPhotos();
    const all = photos.map((photo) => ({
      ...buildStrictRedOverlayExpectation(photo),
      photoDigest: computeCapabilityPhotoDigest(photo),
    }));
    const split = splitItemsByFamily(all, {
      minHeldOut: CAPABILITY_MIN_HELD_OUT_PHOTOS,
      classifyPolarity: (item) => classifyExpectedPolarity(item.expected),
    });
    const samples: CapabilityAuthoringSample[] = split.samples.map((e) => ({ photo: e.photo, expected: e.expected }));
    const heldOut: CapabilityAuthoringSample[] = split.heldOut.map((e) => ({ photo: e.photo, expected: e.expected }));
    const expectedHeldOutFamilies = clusterPhotosIntoFamilies(
      heldOut.map((h) => ({ photo: h.photo, photoDigest: computeCapabilityPhotoDigest(h.photo) })),
    ).length;

    const heldOutPositives = heldOut.filter((h) => classifyExpectedPolarity(h.expected) === 'positive');
    expect(heldOutPositives.length).toBeGreaterThanOrEqual(2);
    for (const pos of heldOutPositives) {
      const exp = pos.expected as Extract<CapabilityAuthoringSample['expected'], { kind: 'mask' }>;
      expect(exp.mustCoverBoxes!.length).toBeGreaterThan(20);
      expect(exp.mustStayClearBoxes!.length).toBeGreaterThan(45);
      const zeroScore = scoreMaskAgainstExpected(new Uint8Array(pos.photo.width * pos.photo.height), pos.photo.width, pos.photo.height, exp, undefined, true, true);
      expect(zeroScore.passed).toBe(false);
    }

    // Reviewer constructions #2 & #3 on real photos 04, 39, and 38:
    const redSess = await openNodeCapabilitySandbox(RED_OVERLAY_CAPABILITY);
    try {
      // Construction #2: fully masked 24x24 protected product tile added to actual output on 04 and 39 MUST fail.
      for (const prefix of ['04-', '39-']) {
        const entry = all.find((x) => x.photo.id.startsWith(prefix))!;
        const exp = entry.expected as Extract<CapabilityAuthoringSample['expected'], { kind: 'mask' }>;
        const protectedTile = exp.mustStayClearBoxes!.find((b) => b.width === 24 && b.height === 24)!;
        expect(protectedTile).toBeDefined();

        const exec = await redSess.executePhoto(entry.photo);
        if (exec.result.kind !== 'exclusion-mask') throw new Error('Expected exclusion-mask');
        const cleanScore = scoreMaskAgainstExpected(exec.result.mask, entry.photo.width, entry.photo.height, exp, undefined, true, true);
        expect(cleanScore.passed).toBe(true);

        const withTile = exec.result.mask.slice();
        for (let y = protectedTile.y; y < protectedTile.y + protectedTile.height; y += 1) {
          for (let x = protectedTile.x; x < protectedTile.x + protectedTile.width; x += 1) {
            withTile[y * entry.photo.width + x] = 255;
          }
        }
        const failPerBox = scoreMaskAgainstExpected(withTile, entry.photo.width, entry.photo.height, exp, undefined, true, false);
        expect(failPerBox.passed).toBe(false);
        expect(failPerBox.clearRequired).toBe(0);
        expect(failPerBox.failureReason).toContain('clear-box-below-bar');

        const failNear = scoreMaskAgainstExpected(withTile, entry.photo.width, entry.photo.height, exp, undefined, true, true);
        expect(failNear.passed).toBe(false);
      }

      // Construction #3: required coverage (`mustCoverBoxes`) PLUS one fully masked 24x24 protected tile
      // on mailbox 38 (which stays well under the extra-area cap!) MUST fail per-box clear scoring.
      const entry38 = all.find((x) => x.photo.id.startsWith('38-'))!;
      const exp38 = entry38.expected as Extract<CapabilityAuthoringSample['expected'], { kind: 'mask' }>;
      const tile38 = exp38.mustStayClearBoxes!.find((b) => b.width === 24 && b.height === 24)!;
      expect(tile38).toBeDefined();
      const coverPlusTile38 = new Uint8Array(entry38.photo.width * entry38.photo.height);
      for (const box of exp38.mustCoverBoxes!) {
        for (let y = box.y; y < box.y + box.height; y += 1) {
          for (let x = box.x; x < box.x + box.width; x += 1) {
            coverPlusTile38[y * entry38.photo.width + x] = 255;
          }
        }
      }
      for (let y = tile38.y; y < tile38.y + tile38.height; y += 1) {
        for (let x = tile38.x; x < tile38.x + tile38.width; x += 1) {
          coverPlusTile38[y * entry38.photo.width + x] = 255;
        }
      }
      const fail38PerBox = scoreMaskAgainstExpected(coverPlusTile38, entry38.photo.width, entry38.photo.height, exp38, undefined, true, false);
      expect(fail38PerBox.passed).toBe(false);
      expect(fail38PerBox.clearRequired).toBe(0);
      expect(fail38PerBox.failureReason).toContain('clear-box-below-bar');
    } finally {
      await redSess.close();
    }

    const redTask = {
      kind: 'mask' as const,
      sentence: RED_OVERLAY_CAPABILITY.description,
      capabilityId: RED_OVERLAY_CAPABILITY.capabilityId,
      name: RED_OVERLAY_CAPABILITY.name,
      useSetSummary: false,
      regionBound: RED_OVERLAY_CAPABILITY.regionBound,
      maskMustStayNearCover: true,
    };

    const authored = await authorCapability({
      task: redTask,
      samples,
      heldOut,
      limits: {
        maxAttempts: 4,
        maxCodeBytes: RED_OVERLAY_CAPABILITY.limits.maxCodeBytes,
        maxMemoryBytes: RED_OVERLAY_CAPABILITY.limits.maxMemoryBytes,
        maxFuel: RED_OVERLAY_CAPABILITY.limits.maxFuel,
        maxMilliseconds: RED_OVERLAY_CAPABILITY.limits.maxMilliseconds,
      },
      openSandbox: (def) => openNodeCapabilitySandbox(def),
      author: async (req) => {
        if (req.attempt === 1) {
          return { source: 'function run(photo, std, summary) { const bad = "red"; return std.u8(photo.width * photo.height); }' };
        }
        return { source: RED_OVERLAY_CAPABILITY.source };
      },
    });

    expect(authored.status).toBe('proven');
    expect(authored.proof.attemptsUsed).toBe(2);
    expect(authored.saved).not.toBeNull();
    expect(authored.proof.maskMustStayNearCover).toBe(true);
    expect(authored.proof.distinctHeldOut).toBe(expectedHeldOutFamilies);
    expect(authored.proof.distinctHeldOut).toBeGreaterThanOrEqual(CAPABILITY_MIN_HELD_OUT_PHOTOS);
    expect(authored.proof.heldOut.every((r) => r.passed && r.lookAlike === false)).toBe(true);

    const verified = await verifyCapabilityProof(
      authored.saved!,
      { samples, heldOut },
      redTask,
      { openSandbox: (def) => openNodeCapabilitySandbox(def), limits: RED_OVERLAY_CAPABILITY.limits },
    );
    expect(verified.status).toBe('valid');
    expect(verified.valid).toBe(true);
  }, 60_000);
});
