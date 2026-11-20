import { existsSync, renameSync, symlinkSync } from 'node:fs';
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
  verifyAndOpenSavedCapabilitySandbox,
  verifyCapabilityProof,
  type CapabilityNamedPhoto,
} from '@/lib/automation/generalImage/capability/capabilityProof';
import {
  CAPABILITY_MASK_NEAR_COVER_MARGIN_PX,
  CAPABILITY_MIN_HELD_OUT_PHOTOS,
  classifyExpectedPolarity,
  clusterPhotosIntoFamilies,
  dilateBinaryMaskSquare,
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
import {
  CAPABILITY_AUTHOR_HELP,
  loadSortedPhotosFromDirectory,
  openValidatedOutputDir,
  runCapabilityAuthorCli,
  writeExclusiveAnchoredProof,
} from './capability-author';
import { decodeSource } from './marketplaceBatch/decode';

const SMB_ROOT = '/Users/josenunez/Projects/Photo Editor/tests/fixtures/photos/smb';
const SMB_MAILBOXES_DIR = join(SMB_ROOT, 'mailboxes');
const SMB_CMYK_LOCKER = join(SMB_ROOT, 'lockers', '59-High_School_3_Tier.jpg');
const HAS_SMB_FIXTURES = existsSync(SMB_MAILBOXES_DIR);
const HAS_SMB_CMYK_LOCKER = existsSync(SMB_CMYK_LOCKER);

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

      // 11. Deterministic parent-swap race: replacing outDir with a symlink to photosDir right after
      // authoring finishes MUST NOT redirect the proof write into --photos.
      const raceOutDir = join(work, 'race-out');
      const raceMovedDir = join(work, 'race-out-moved');
      await mkdir(raceOutDir, { recursive: true });
      let swapped = false;
      const raceStderr: string[] = [];
      const resRace = await runCapabilityAuthorCli(
        ['--photos', photosDir, '--candidates', candidatesPath, '--task', taskOk, '--out', join(raceOutDir, 'landed.json')],
        {
          stdout: (line) => {
            if (!swapped && line.includes('proven')) {
              swapped = true;
              renameSync(raceOutDir, raceMovedDir);
              symlinkSync(photosDir, raceOutDir);
            }
          },
          stderr: (line) => raceStderr.push(line),
        },
      );
      expect(swapped).toBe(true);
      expect(resRace.exitCode).toBe(1);
      expect(existsSync(join(photosDir, 'landed.json'))).toBe(false);

      // 11b. Direct anchored-writer race: swap output parent to symlink -> photosDir IMMEDIATELY after
      // openValidatedOutputDir (after realpath), before writeExclusiveAnchoredProof. The pinned-cwd
      // child process MUST reject on device+inode mismatch and never write into photosDir.
      const directOutDir = join(work, 'direct-race-out');
      const directMovedDir = join(work, 'direct-race-moved');
      await mkdir(directOutDir, { recursive: true });
      const realPhotosRoot = join(work, 'photos');
      const anchor = await openValidatedOutputDir(directOutDir, realPhotosRoot);
      try {
        renameSync(directOutDir, directMovedDir);
        symlinkSync(photosDir, directOutDir);
        await expect(
          writeExclusiveAnchoredProof(anchor, 'direct-landed.json', '{"forged":true}\n'),
        ).rejects.toThrow(/device\/inode mismatch/i);
        expect(existsSync(join(photosDir, 'direct-landed.json'))).toBe(false);
      } finally {
        await anchor.close();
      }

      // 12. --work option: uses caller-supplied existing empty real directory (creating no directories at all),
      // refuses missing/non-empty/symlink/in-photos/outDir-aliased --work directories, and documents behaviour in help.
      expect(CAPABILITY_AUTHOR_HELP).toContain('--work');
      expect(CAPABILITY_AUTHOR_HELP).toContain('OS temp');

      const sandboxWorkDir = join(work, 'sandbox-work');
      await mkdir(sandboxWorkDir, { recursive: true });
      // A private temp root for this run: other test files create sandbox folders in the shared one.
      const privateTmp = join(work, 'private-tmp');
      await mkdir(privateTmp, { recursive: true });
      const previousTmpdir = process.env.TMPDIR;
      process.env.TMPDIR = privateTmp;
      const resWithWork = await runCapabilityAuthorCli(
        [
          '--photos', photosDir,
          '--candidates', candidatesPath,
          '--task', taskOk,
          '--work', sandboxWorkDir,
          '--out', join(outDir, 'with-work-ok.json'),
        ],
        { stdout: () => {}, stderr: () => {} },
      );
      expect(resWithWork.exitCode).toBe(0);
      expect(resWithWork.authoring?.status).toBe('proven');
      expect(existsSync(sandboxWorkDir)).toBe(true);
      expect(await readdir(sandboxWorkDir)).toEqual([]);
      if (previousTmpdir === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previousTmpdir;
      expect(await readdir(privateTmp)).toEqual([]);

      // Missing --work directory is refused and NOT created.
      const missingWorkDir = join(work, 'missing-sandbox-work');
      const resMissingWork = await runCapabilityAuthorCli(
        ['--photos', photosDir, '--candidates', candidatesPath, '--task', taskOk, '--work', missingWorkDir, '--out', join(outDir, 'mw.json')],
        { stdout: () => {}, stderr: () => {} },
      );
      expect(resMissingWork.exitCode).toBe(1);
      expect(existsSync(missingWorkDir)).toBe(false);

      // Non-empty --work directory is refused.
      const nonEmptyWorkDir = join(work, 'nonempty-work');
      await mkdir(nonEmptyWorkDir, { recursive: true });
      await writeFile(join(nonEmptyWorkDir, 'keep.txt'), 'hi', 'utf8');
      const resNonEmptyWork = await runCapabilityAuthorCli(
        ['--photos', photosDir, '--candidates', candidatesPath, '--task', taskOk, '--work', nonEmptyWorkDir, '--out', join(outDir, 'new.json')],
        { stdout: () => {}, stderr: () => {} },
      );
      expect(resNonEmptyWork.exitCode).toBe(1);

      // Symlink --work directory is refused.
      const symlinkWorkDir = join(work, 'symlink-work');
      await symlink(sandboxWorkDir, symlinkWorkDir);
      const resSymlinkWork = await runCapabilityAuthorCli(
        ['--photos', photosDir, '--candidates', candidatesPath, '--task', taskOk, '--work', symlinkWorkDir, '--out', join(outDir, 'sw.json')],
        { stdout: () => {}, stderr: () => {} },
      );
      expect(resSymlinkWork.exitCode).toBe(1);

      // --work inside --photos is refused.
      const workInsidePhotos = join(photosDir, 'empty-sub');
      await mkdir(workInsidePhotos, { recursive: true });
      const resWorkInPhotos = await runCapabilityAuthorCli(
        ['--photos', photosDir, '--candidates', candidatesPath, '--task', taskOk, '--work', workInsidePhotos, '--out', join(outDir, 'wip.json')],
        { stdout: () => {}, stderr: () => {} },
      );
      expect(resWorkInPhotos.exitCode).toBe(1);
      await rm(workInsidePhotos, { recursive: true, force: true });

      // --work equal to --out directory is refused.
      const emptyOutDir = join(work, 'empty-out-dir');
      await mkdir(emptyOutDir, { recursive: true });
      const resWorkSameOut = await runCapabilityAuthorCli(
        ['--photos', photosDir, '--candidates', candidatesPath, '--task', taskOk, '--work', emptyOutDir, '--out', join(emptyOutDir, 'same.json')],
        { stdout: () => {}, stderr: () => {} },
      );
      expect(resWorkSameOut.exitCode).toBe(1);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  it.skipIf(!HAS_SMB_CMYK_LOCKER)('decodes CMYK JPEG (59-High_School_3_Tier.jpg) via lazy sRGB colour decoder and closes it cleanly in finally', async () => {
    const work = await mkdtemp(join(tmpdir(), 'gimpshop-capauthor-cmyk-'));
    const privateTmp = join(work, 'private-tmp');
    const previousTmpdir = process.env.TMPDIR;
    try {
      const photosDir = join(work, 'photos');
      await mkdir(photosDir, { recursive: true });
      await mkdir(privateTmp, { recursive: true });
      const cmykBytes = await readFile(SMB_CMYK_LOCKER);
      // Confirm raw decodeSource rejects this CMYK JPEG before decodeSourceSrgb handles it.
      expect(decodeSource(new Uint8Array(cmykBytes.buffer, cmykBytes.byteOffset, cmykBytes.byteLength)).ok).toBe(false);
      await writeFile(join(photosDir, '01-cmyk.jpg'), cmykBytes);
      await writeFile(join(photosDir, '02-srgb.png'), makePngBuffer(16, 16, () => {}));

      process.env.TMPDIR = privateTmp;
      const loaded = await loadSortedPhotosFromDirectory(photosDir);
      expect(loaded).toHaveLength(2);
      const cmykPhoto = loaded.find((p) => p.id === '01-cmyk.jpg');
      expect(cmykPhoto).toBeDefined();
      expect(cmykPhoto!.width).toBeGreaterThan(100);
      expect(cmykPhoto!.height).toBeGreaterThan(100);
      expect(cmykPhoto!.rgba.byteLength).toBe(cmykPhoto!.width * cmykPhoto!.height * 4);
      // Browser decoder cleaned up its temp profile directory on close().
      expect(await readdir(privateTmp)).toEqual([]);
    } finally {
      if (previousTmpdir === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previousTmpdir;
      await rm(work, { recursive: true, force: true });
    }
  }, 30_000);

  it('documents the CMYK loopback HTTP listener and transient Chromium profile in CLI help, including with --work', () => {
    expect(CAPABILITY_AUTHOR_HELP).toMatch(/127\.0\.0\.1|loopback/i);
    expect(CAPABILITY_AUTHOR_HELP).toMatch(/chromium.*profile|transient.*profile/i);
    expect(CAPABILITY_AUTHOR_HELP).toMatch(/--work/);
  });

  it('opens a verified saved capability end to end through the production Node sandbox entrypoint', async () => {
    const makeTilePhoto = (id: string, variant: number, withBlueCorner: boolean): CapabilityNamedPhoto => {
      const width = 48;
      const height = 48;
      const rgba = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const idx = (y * width + x) * 4;
          const base = variant === 0
            ? (x < 24 ? 225 : 190)
            : variant === 1
              ? (y < 24 ? 235 : 175)
              : variant === 2
                ? (((x + y) % 10 < 5) ? 230 : 185)
                : variant === 3
                  ? ((x > 16 && y > 16) ? 160 : 240)
                  : (((x * 2 + y) % 12 < 6) ? 220 : 170);
          rgba[idx] = base;
          rgba[idx + 1] = base;
          rgba[idx + 2] = base;
          rgba[idx + 3] = 255;
        }
      }
      if (withBlueCorner) {
        for (let y = 0; y < 8; y += 1) {
          for (let x = 0; x < 8; x += 1) {
            const idx = (y * width + x) * 4;
            rgba[idx] = 15;
            rgba[idx + 1] = 25;
            rgba[idx + 2] = 240;
          }
        }
      }
      return { id, width, height, rgba };
    };
    const blueSource = `
function run(photo, std) {
  const n = photo.width * photo.height;
  const out = std.u8(n);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (photo.rgba[p + 2] > 180 && photo.rgba[p] < 60 && photo.rgba[p + 1] < 60) {
      out[i] = 255;
    }
  }
  return out;
}
`.trim();
    const expectedPos = {
      kind: 'mask' as const,
      mustCoverBoxes: [{ x: 0, y: 0, width: 8, height: 8 }],
      mustStayClearBoxes: [{ x: 16, y: 16, width: 24, height: 24 }],
    };
    const expectedNeg = { kind: 'mask' as const, expectEmpty: true as const };
    const samples = [
      { photo: makeTilePhoto('s1.png', 0, true), expected: expectedPos },
      { photo: makeTilePhoto('s2.png', 1, false), expected: expectedNeg },
    ];
    const heldOut = [
      { photo: makeTilePhoto('h1.png', 2, true), expected: expectedPos },
      { photo: makeTilePhoto('h2.png', 3, true), expected: expectedPos },
      { photo: makeTilePhoto('h3.png', 4, false), expected: expectedNeg },
    ];
    const task = {
      kind: 'mask' as const,
      sentence: 'Mask solid blue corner mark on test tiles.',
      maskKind: 'exclusion-mask' as const,
      regionBound: { scope: 'corners' as const, maxChangedFraction: 0.25 },
    };

    const authored = await authorCapability({
      task,
      samples,
      heldOut,
      author: async () => ({ source: blueSource }),
      openSandbox: (def) => openNodeCapabilitySandbox(def),
    });
    expect(authored.status).toBe('proven');

    const opened = await verifyAndOpenSavedCapabilitySandbox(
      authored.saved!,
      { samples, heldOut },
      task,
      { openSandbox: (def) => openNodeCapabilitySandbox(def) },
    );
    expect(opened.status).toBe('valid');
    expect(opened.valid).toBe(true);
    if (!opened.valid) throw new Error('Expected verified Node open to succeed');
    try {
      expect(opened.definition.selfTests).toEqual([]);
      const exec = await opened.session.executePhoto(samples[0]!.photo);
      expect(exec.result.kind).toBe('exclusion-mask');
      if (exec.result.kind === 'exclusion-mask') {
        expect(exec.result.nonZeroPixels).toBe(64);
      }
    } finally {
      await opened.session.close();
    }
  }, 30_000);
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
   * Builds a per-pixel protected mask directly from the photograph: every pixel that is not
   * near-white studio background (`r < 235 || g < 235 || b < 235`) and not inside `allowedHalo`
   * (when supplied) is strictly protected with zero false-positive tolerance.
   */
  function buildPhotoProtectedMask(
    rgba: Uint8Array,
    width: number,
    height: number,
    allowedHalo: Uint8Array | null,
  ): Uint8Array {
    const total = width * height;
    const prot = new Uint8Array(total);
    for (let i = 0; i < total; i += 1) {
      if (allowedHalo && allowedHalo[i]! > 0) continue;
      const p = i * 4;
      if (rgba[p]! < 235 || rgba[p + 1]! < 235 || rgba[p + 2]! < 235) {
        prot[i] = 255;
      }
    }
    return prot;
  }

  /**
   * Strict ground-truth helper for the `MAILBOXES` bottom-right corner mark:
   * builds `mustCoverBoxes`, per-tile `mustStayClearBoxes`, AND a photo-derived `protectedMask`
   * covering every non-white product pixel outside the corner-mark box grown by its 12 px halo.
   */
  function buildStrictCornerMarkExpectation(photo: CapabilityNamedPhoto): CapabilityAuthoringSample {
    const { width, height, rgba, id } = photo;
    const noRepeatedCornerMark = id.startsWith('04-')
      || id.startsWith('11-')
      || id.startsWith('39-')
      || id.startsWith('40-');
    if (noRepeatedCornerMark) {
      return {
        photo,
        expected: {
          kind: 'mask',
          expectEmpty: true,
          protectedMask: buildPhotoProtectedMask(rgba, width, height, null),
        },
      };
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
      return {
        photo,
        expected: {
          kind: 'mask',
          expectEmpty: true,
          protectedMask: buildPhotoProtectedMask(rgba, width, height, null),
        },
      };
    }

    const coverBox: CapabilityMaskBox = {
      x: minX,
      y: minY,
      width: maxX - minX + 1,
      height: maxY - minY + 1,
    };

    // Allowed logo halo (12 px around coverBox) leaves the entire mailbox body and photo 43's pedestal protected.
    const logoHalo = 12;
    const allowedLogo = new Uint8Array(width * height);
    const lx0 = Math.max(0, coverBox.x - logoHalo);
    const ly0 = Math.max(0, coverBox.y - logoHalo);
    const lx1 = Math.min(width, coverBox.x + coverBox.width + logoHalo);
    const ly1 = Math.min(height, coverBox.y + coverBox.height + logoHalo);
    for (let y = ly0; y < ly1; y += 1) {
      allowedLogo.fill(1, y * width + lx0, y * width + lx1);
    }
    const protectedMask = buildPhotoProtectedMask(rgba, width, height, allowedLogo);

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
        protectedMask,
      },
    };
  }

  /**
   * Strict ground-truth helper for the red promotional overlay text (`02`, `03`, `04`, `38`, `39`):
   * extracts horizontally merged 4x4 coral-red stroke runs (`mustCoverBoxes`), per-tile clear boxes,
   * AND a photo-derived `protectedMask` covering every non-white product pixel outside the labelled
   * coral-red text region grown by its 16 px drop-shadow halo.
   */
  function buildStrictRedOverlayExpectation(photo: CapabilityNamedPhoto): CapabilityAuthoringSample {
    const { width, height, rgba, id } = photo;
    const isRedOverlay = id.startsWith('02-')
      || id.startsWith('03-')
      || id.startsWith('04-')
      || id.startsWith('38-')
      || id.startsWith('39-');
    if (!isRedOverlay) {
      return {
        photo,
        expected: {
          kind: 'mask',
          expectEmpty: true,
          protectedMask: buildPhotoProtectedMask(rgba, width, height, null),
        },
      };
    }

    const isCoralRed = (r: number, g: number, b: number): boolean =>
      r >= 132 && r - g >= 40 && r - b >= 45 && g - b <= 20 && b - g <= 14;

    // 0. Build the photo-derived protected mask: every non-white pixel outside coral-red text grown by its 16 px halo.
    const rawRedText = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i += 1) {
      const p = i * 4;
      if (isCoralRed(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!)) {
        rawRedText[i] = 1;
      }
    }
    const allowedTextHalo = dilateBinaryMaskSquare(rawRedText, width, height, 16);
    const protectedMask = buildPhotoProtectedMask(rgba, width, height, allowedTextHalo);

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
        protectedMask,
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
      true,
    );
    expect(patchedScoreNearCover.passed).toBe(false);
    expect(patchedScoreNearCover.failureReason).toContain('mask-outside-near-cover');
    expect(patchedScoreNearCover.failureReason).toContain('protected-mask-overlap');

    // Negative-control construction: 100x10 (1,000 px) door patch at (640, 45) on negative mailbox 39
    // passes the corners regionBound and exhausted the old 0.001 empty-mask allowance; under
    // negativesMustBeEmpty: true AND protectedMask it MUST fail.
    const neg39 = all.find((x) => x.photo.id.startsWith('39-'))!;
    const expNeg39 = neg39.expected as Extract<CapabilityAuthoringSample['expected'], { kind: 'mask' }>;
    const doorPatch39 = new Uint8Array(neg39.photo.width * neg39.photo.height);
    for (let y = 45; y < 55; y += 1) {
      for (let x = 640; x < 740; x += 1) {
        doorPatch39[y * neg39.photo.width + x] = 255;
      }
    }
    const oldAllowancePass39 = scoreMaskAgainstExpected(
      doorPatch39,
      neg39.photo.width,
      neg39.photo.height,
      { kind: 'mask', expectEmpty: true },
      undefined,
      true,
      true,
      false,
    );
    expect(oldAllowancePass39.passed).toBe(true);
    const failNegEmpty39 = scoreMaskAgainstExpected(
      doorPatch39,
      neg39.photo.width,
      neg39.photo.height,
      { kind: 'mask', expectEmpty: true },
      undefined,
      true,
      true,
      true,
    );
    expect(failNegEmpty39.passed).toBe(false);
    expect(failNegEmpty39.failureReason).toContain('expected-empty-mask');
    const failProtNeg39 = scoreMaskAgainstExpected(
      doorPatch39,
      neg39.photo.width,
      neg39.photo.height,
      expNeg39,
      undefined,
      true,
      true,
      true,
    );
    expect(failProtNeg39.passed).toBe(false);
    expect(failProtNeg39.failureReason).toContain('protected-mask-overlap');

    const cornerTask = {
      kind: 'mask' as const,
      sentence: CORNER_LOGO_CAPABILITY.description,
      capabilityId: CORNER_LOGO_CAPABILITY.capabilityId,
      name: CORNER_LOGO_CAPABILITY.name,
      useSetSummary: true,
      regionBound: CORNER_LOGO_CAPABILITY.regionBound,
      maskMustStayNearCover: true,
      negativesMustBeEmpty: true,
    };

    // Confirm a corner-logo candidate that paints the 100x10 door patch on negative 39 cannot prove.
    const poisonedCornerSource = CORNER_LOGO_CAPABILITY.source.replace(
      /return mask;\s*\}$/,
      `
  let nonZeroNow = 0;
  for (let i = 0; i < width * height; i++) { if (mask[i] > 0) { nonZeroNow++; } }
  if (nonZeroNow === 0 && rgba[(50 * width + 690) * 4] < 235) {
    for (let py = 45; py < 55; py++) {
      for (let px = 640; px < 740; px++) {
        mask[py * width + px] = 255;
      }
    }
  }
  return mask;
}
      `.trim(),
    );
    const poisonedCornerAuth = await authorCapability({
      task: cornerTask,
      samples,
      heldOut,
      limits: {
        maxAttempts: 1,
        maxCodeBytes: CORNER_LOGO_CAPABILITY.limits.maxCodeBytes,
        maxMemoryBytes: CORNER_LOGO_CAPABILITY.limits.maxMemoryBytes,
        maxFuel: CORNER_LOGO_CAPABILITY.limits.maxFuel,
        maxMilliseconds: CORNER_LOGO_CAPABILITY.limits.maxMilliseconds,
      },
      openSandbox: (def) => openNodeCapabilitySandbox(def),
      author: async () => ({
        source: poisonedCornerSource,
        setReducerSource: CORNER_LOGO_CAPABILITY.setReducerSource,
      }),
    });
    expect(poisonedCornerAuth.status).toBe('not-proven');
    expect(poisonedCornerAuth.saved).toBeNull();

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

      // Construction #4: 33,994-pixel connected addition on non-white product door/frame pixels between
      // the old 24x24 clear tiles on held-out 04 (inside the near-cover region) passed clear-tile-only
      // scoring without protectedMask, and MUST fail under protectedMask.
      const entry04 = all.find((x) => x.photo.id.startsWith('04-'))!;
      const exp04 = entry04.expected as Extract<CapabilityAuthoringSample['expected'], { kind: 'mask' }>;
      const exec04 = await redSess.executePhoto(entry04.photo);
      if (exec04.result.kind !== 'exclusion-mask') throw new Error('Expected exclusion-mask');
      const w04 = entry04.photo.width;
      const h04 = entry04.photo.height;
      const inClear04 = new Uint8Array(w04 * h04);
      for (const b of exp04.mustStayClearBoxes!) {
        for (let y = b.y; y < b.y + b.height; y += 1) {
          inClear04.fill(1, y * w04 + b.x, y * w04 + b.x + b.width);
        }
      }
      const inNear04 = new Uint8Array(w04 * h04);
      for (const b of exp04.mustCoverBoxes!) {
        const x0 = Math.max(0, b.x - CAPABILITY_MASK_NEAR_COVER_MARGIN_PX);
        const y0 = Math.max(0, b.y - CAPABILITY_MASK_NEAR_COVER_MARGIN_PX);
        const x1 = Math.min(w04, b.x + b.width + CAPABILITY_MASK_NEAR_COVER_MARGIN_PX);
        const y1 = Math.min(h04, b.y + b.height + CAPABILITY_MASK_NEAR_COVER_MARGIN_PX);
        for (let y = y0; y < y1; y += 1) {
          inNear04.fill(1, y * w04 + x0, y * w04 + x1);
        }
      }
      const gapAvail04 = new Uint8Array(w04 * h04);
      for (let i = 0; i < w04 * h04; i += 1) {
        if (
          inNear04[i] === 1
          && inClear04[i] === 0
          && exec04.result.mask[i] === 0
          && (entry04.photo.rgba[i * 4]! < 235 || entry04.photo.rgba[i * 4 + 1]! < 235 || entry04.photo.rgba[i * 4 + 2]! < 235)
        ) {
          gapAvail04[i] = 1;
        }
      }
      // Grow a connected component of up to 33,994 non-white door/frame pixels between clear tiles on 04.
      const with33994On04 = exec04.result.mask.slice();
      const vis04 = new Uint8Array(w04 * h04);
      const q04 = new Int32Array(w04 * h04);
      let added04 = 0;
      const targetAdd04 = 33_994;
      for (let start = 0; start < w04 * h04 && added04 < targetAdd04; start += 1) {
        if (gapAvail04[start] === 0 || vis04[start] !== 0 || exp04.protectedMask![start] === 0) continue;
        let head = 0;
        let tail = 0;
        q04[tail++] = start;
        vis04[start] = 1;
        while (head < tail && added04 < targetAdd04) {
          const cur = q04[head++]!;
          with33994On04[cur] = 255;
          added04 += 1;
          const cx = cur % w04;
          const cy = (cur - cx) / w04;
          if (cx > 0 && gapAvail04[cur - 1] === 1 && vis04[cur - 1] === 0) { vis04[cur - 1] = 1; q04[tail++] = cur - 1; }
          if (cx + 1 < w04 && gapAvail04[cur + 1] === 1 && vis04[cur + 1] === 0) { vis04[cur + 1] = 1; q04[tail++] = cur + 1; }
          if (cy > 0 && gapAvail04[cur - w04] === 1 && vis04[cur - w04] === 0) { vis04[cur - w04] = 1; q04[tail++] = cur - w04; }
          if (cy + 1 < h04 && gapAvail04[cur + w04] === 1 && vis04[cur + w04] === 0) { vis04[cur + w04] = 1; q04[tail++] = cur + w04; }
        }
      }
      expect(added04).toBe(targetAdd04);
      const oldClearOnly04 = scoreMaskAgainstExpected(
        with33994On04,
        w04,
        h04,
        { kind: 'mask', mustCoverBoxes: exp04.mustCoverBoxes, mustStayClearBoxes: exp04.mustStayClearBoxes },
        undefined,
        true,
        true,
      );
      expect(oldClearOnly04.passed).toBe(true);
      const failProtected04 = scoreMaskAgainstExpected(
        with33994On04,
        w04,
        h04,
        exp04,
        undefined,
        true,
        true,
        true,
      );
      expect(failProtected04.passed).toBe(false);
      expect(failProtected04.failureReason).toContain('protected-mask-overlap');

      // Construction #5: 25x92 rectangle at (384, 156) plus 325x1 line at (376, 172) on mailbox 38
      // fit between clear tiles inside the near-cover region, passed clear-tile-only scoring, and MUST fail protectedMask.
      const exec38 = await redSess.executePhoto(entry38.photo);
      if (exec38.result.kind !== 'exclusion-mask') throw new Error('Expected exclusion-mask');
      const withRectAndLine38 = exec38.result.mask.slice();
      for (let y = 156; y < 156 + 92; y += 1) {
        for (let x = 384; x < 384 + 25; x += 1) {
          withRectAndLine38[y * entry38.photo.width + x] = 255;
        }
      }
      for (let x = 376; x < 376 + 325; x += 1) {
        withRectAndLine38[172 * entry38.photo.width + x] = 255;
      }
      const oldClearOnly38 = scoreMaskAgainstExpected(
        withRectAndLine38,
        entry38.photo.width,
        entry38.photo.height,
        { kind: 'mask', mustCoverBoxes: exp38.mustCoverBoxes, mustStayClearBoxes: exp38.mustStayClearBoxes },
        undefined,
        true,
        true,
      );
      expect(oldClearOnly38.passed).toBe(true);
      const failProtected38 = scoreMaskAgainstExpected(
        withRectAndLine38,
        entry38.photo.width,
        entry38.photo.height,
        exp38,
        undefined,
        true,
        true,
        true,
      );
      expect(failProtected38.passed).toBe(false);
      expect(failProtected38.failureReason).toContain('protected-mask-overlap');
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
      negativesMustBeEmpty: true,
    };

    // Confirm a red-overlay candidate emitting the 25x92 rectangle + 325x1 line on mailbox 38 fails authoring.
    const poisonedRedSource = RED_OVERLAY_CAPABILITY.source.replace(
      /return mask;\s*\}$/,
      `
  let maskedNow = 0;
  for (let i = 0; i < n; i++) { if (mask[i] > 0) { maskedNow++; } }
  if (maskedNow > 88000) {
    for (let py = 156; py < 248; py++) {
      for (let px = 384; px < 409; px++) {
        mask[py * width + px] = 255;
      }
    }
    for (let px = 376; px < 701; px++) {
      mask[172 * width + px] = 255;
    }
  }
  return mask;
}
      `.trim(),
    );
    const poisonedRedAuth = await authorCapability({
      task: redTask,
      samples,
      heldOut,
      limits: {
        maxAttempts: 1,
        maxCodeBytes: RED_OVERLAY_CAPABILITY.limits.maxCodeBytes,
        maxMemoryBytes: RED_OVERLAY_CAPABILITY.limits.maxMemoryBytes,
        maxFuel: RED_OVERLAY_CAPABILITY.limits.maxFuel,
        maxMilliseconds: RED_OVERLAY_CAPABILITY.limits.maxMilliseconds,
      },
      openSandbox: (def) => openNodeCapabilitySandbox(def),
      author: async () => ({ source: poisonedRedSource }),
    });
    expect(poisonedRedAuth.status).toBe('not-proven');
    expect(poisonedRedAuth.saved).toBeNull();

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

    // Real-photo shifted look-alike check: mailbox 02 plus copies shifted ±20 px on its 1000x1000 canvas
    // MUST collapse into ONE similarity family in CLI splitting, authoring, and verification.
    const mb02 = photos.find((p) => p.id.startsWith('02-'))!;
    const shiftRealX = (p: CapabilityNamedPhoto, id: string, dx: number): CapabilityNamedPhoto => {
      const out = new Uint8Array(p.width * p.height * 4).fill(255);
      for (let y = 0; y < p.height; y += 1) {
        for (let x = 0; x < p.width; x += 1) {
          const sx = x - dx;
          if (sx >= 0 && sx < p.width) {
            const d = (y * p.width + x) * 4;
            const s = (y * p.width + sx) * 4;
            out[d] = p.rgba[s]!;
            out[d + 1] = p.rgba[s + 1]!;
            out[d + 2] = p.rgba[s + 2]!;
            out[d + 3] = p.rgba[s + 3]!;
          }
        }
      }
      return { id, width: p.width, height: p.height, rgba: out };
    };
    const mb02Left20 = shiftRealX(mb02, '02-shift-left-20.jpg', -20);
    const mb02Right20 = shiftRealX(mb02, '02-shift-right-20.jpg', 20);
    const shiftedRealFamilies = clusterPhotosIntoFamilies([
      { photo: mb02, photoDigest: computeCapabilityPhotoDigest(mb02) },
      { photo: mb02Left20, photoDigest: computeCapabilityPhotoDigest(mb02Left20) },
      { photo: mb02Right20, photoDigest: computeCapabilityPhotoDigest(mb02Right20) },
    ]);
    expect(shiftedRealFamilies).toHaveLength(1);

    const negSample = all.find((x) => x.photo.id.startsWith('01-'))!;
    const negHeld = all.find((x) => x.photo.id.startsWith('05-'))!;
    const samplePos = all.find((x) => x.photo.id.startsWith('03-'))!;
    let shiftedRealAuthorCalls = 0;
    const shiftedRealRefused = await authorCapability({
      task: redTask,
      samples: [
        { photo: samplePos.photo, expected: samplePos.expected },
        { photo: negSample.photo, expected: negSample.expected },
      ],
      heldOut: [
        buildStrictRedOverlayExpectation(mb02),
        buildStrictRedOverlayExpectation({ ...mb02Left20, id: '02-left20.jpg' }),
        buildStrictRedOverlayExpectation({ ...mb02Right20, id: '02-right20.jpg' }),
        { photo: negHeld.photo, expected: negHeld.expected },
      ],
      openSandbox: (def) => openNodeCapabilitySandbox(def),
      author: async () => {
        shiftedRealAuthorCalls += 1;
        return { source: RED_OVERLAY_CAPABILITY.source };
      },
    });
    expect(shiftedRealRefused.status).toBe('refused');
    expect(shiftedRealRefused.refusalReason).toBe('too-few-distinct-held-out-photos');
    expect(shiftedRealRefused.proof.distinctHeldOut).toBe(2);
    expect(shiftedRealAuthorCalls).toBe(0);
  }, 60_000);
});

describe('capability-author CLI --engine path (recorded worker fixture, zero paid calls)', () => {
  it('refuses --engine without --confirm-share before any network call and proves end-to-end via local worker', async () => {
    const { createServer } = await import('node:net');
    const { createGeneralImageWorkerService } = await import('./generalImageWorker/service');
    const freePort = () => new Promise<number>((resolvePort, rejectPort) => {
      const probe = createServer();
      probe.once('error', rejectPort);
      probe.listen(0, '127.0.0.1', () => {
        const addr = probe.address();
        probe.close(() => (typeof addr === 'object' && addr ? resolvePort(addr.port) : rejectPort(new Error('No port'))));
      });
    });

    const root = await mkdtemp(join(tmpdir(), 'cap-cli-engine-'));
    const photosDir = join(root, 'photos');
    const outDir = join(root, 'out');
    const workerDir = join(root, 'worker-state');
    await mkdir(photosDir, { recursive: true });
    await mkdir(outDir, { recursive: true });
    await mkdir(workerDir, { recursive: true });

    try {
      const expectedByFile: Record<string, unknown> = {};
      for (let i = 0; i < 6; i += 1) {
        const withBadge = i % 2 === 0;
        const name = `photo-${i}.png`;
        await writeFile(join(photosDir, name), makePngBuffer(32, 32, (rgba) => {
          drawDistinctBadgePhoto(rgba, 32, 32, i, withBadge);
        }));
        expectedByFile[name] = withBadge ? POSITIVE_CLI_EXPECTED : { expectEmpty: true };
      }
      const taskPath = join(root, 'task.json');
      await writeFile(taskPath, JSON.stringify({
        kind: 'mask',
        maskKind: 'exclusion-mask',
        sentence: 'Mask the blue badge in the bottom-right corner.',
        capabilityId: 'blue-corner-badge',
        name: 'Blue corner badge',
        expectedByFile,
      }));

      const seenTurns: unknown[] = [];
      let dispatchCalls = 0;
      const port = await freePort();
      const token = 'd'.repeat(64);
      const origin = 'http://127.0.0.1:5173';
      const service = createGeneralImageWorkerService({
        origin,
        token,
        port,
        capabilityAuthoringDirectory: workerDir,
        capabilityAuthor: {
          recipient: 'codex-cli',
          model: 'gpt-6.2-sol',
          reserveMicros: 350_000,
          async dispatch(turn, _signal, onPaidDispatch) {
            dispatchCalls += 1;
            seenTurns.push(turn);
            await onPaidDispatch?.();
            return {
              proposal: { source: GOOD_BADGE_SOURCE, setReducerSource: null },
              actualMicros: 0,
              model: 'gpt-6.2-sol',
            };
          },
        },
        backend: {} as never,
        runner: { close: async () => undefined } as never,
      });
      await service.listen();

      try {
        const engineUri = `http://127.0.0.1:${port}#${token}`;
        const errs: string[] = [];
        const logs: string[] = [];
        // Missing --confirm-share MUST refuse before contacting the worker.
        const unconfirmed = await runCapabilityAuthorCli(
          ['--photos', photosDir, '--engine', engineUri, '--task', taskPath, '--out', join(outDir, 'unconfirmed.json')],
          { stdout: (l) => logs.push(l), stderr: (l) => errs.push(l) },
        );
        expect(unconfirmed.exitCode).toBe(1);
        expect(errs.join('\n')).toContain('--confirm-share');
        expect(dispatchCalls).toBe(0);

        // Confirmed run proves on samples + held-out with zero thumbnails by default and never leaks heldOut.
        const outPath = join(outDir, 'proven.json');
        const res = await runCapabilityAuthorCli(
          ['--photos', photosDir, '--engine', engineUri, '--confirm-share', '--cap-micros', '700000', '--task', taskPath, '--out', outPath],
          { stdout: (l) => logs.push(l), stderr: (l) => errs.push(l) },
        );
        expect(res.exitCode).toBe(0);
        expect(res.authoring?.status).toBe('proven');
        expect(res.spend).toEqual({ calls: 1, actualMicros: 0, unsettledMicros: 0 });
        expect(dispatchCalls).toBe(1);
        expect(seenTurns).toHaveLength(1);
        const sent = seenTurns[0] as { recipient: string; shareThumbnails: boolean; sampleThumbnails?: unknown; samples: Array<{ photoId: string }> };
        expect(sent.recipient).toBe('codex-cli');
        expect(sent.shareThumbnails).toBe(false);
        expect(sent.sampleThumbnails).toBeUndefined();
        const saved = parseSavedCapabilityJson(await readFile(outPath, 'utf8'));
        expect(saved?.proof.status).toBe('proven');
        // Only the tuning sample photos were sent; zero held-out photos left the device.
        const heldOutIds = new Set(saved!.proof.heldOut.map((h) => h.photoId));
        expect(sent.samples.map((s) => s.photoId)).toEqual(saved!.proof.samples.map((s) => s.photoId));
        expect(sent.samples.some((s) => heldOutIds.has(s.photoId))).toBe(false);
      } finally {
        await service.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);
});
