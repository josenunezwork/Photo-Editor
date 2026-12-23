import { existsSync, renameSync, symlinkSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { devPhotosPath } from '@/test/devPhotos';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import {
  authorCapability,
  type CapabilityAuthoringSample,
} from '@/lib/automation/generalImage/capability/capabilityAuthoring';
import { parseSavedCapabilityJson, verifyAndOpenSavedCapabilitySandbox, verifyCapabilityProof, type CapabilityNamedPhoto } from '@/lib/automation/generalImage/capability/capabilityProof';
import { CAPABILITY_MIN_HELD_OUT_PHOTOS } from '@/lib/automation/generalImage/capability/capabilityScoring';

import { openNodeCapabilitySandbox } from './catalogue/capabilityNodeSandbox';
import {
  CAPABILITY_AUTHOR_HELP,
  loadSortedPhotosFromDirectory,
  openValidatedOutputDir,
  runCapabilityAuthorCli,
  writeExclusiveAnchoredProof,
} from './capability-author';
import { decodeSource } from './marketplaceBatch/decode';

const SMB_ROOT = devPhotosPath('smb');
const SMB_CMYK_LOCKER = join(SMB_ROOT, 'lockers', '59-High_School_3_Tier.jpg');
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

  it('refuses a fuel-exhausting attempt in the real Node child sandbox and proves the next, and refuses one that outlives its time limit', async () => {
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
        // The longest limit there is: only the count of steps may end the first attempt.
        maxMilliseconds: 1_000,
      },
      openSandbox: (def) => openNodeCapabilitySandbox(def),
      author: async (req) => {
        seenCodes.push(req.previousAttempt?.runtimeError?.code);
        if (req.attempt === 1) return { source: fuelExhaustSource };
        return { source: GOOD_BADGE_SOURCE };
      },
    });

    expect(result.status).toBe('proven');
    expect(result.attempts.map((a) => a.outcome)).toEqual(['refused', 'proven']);
    expect(seenCodes[1]).toBe('capability-fuel-exhausted');

    // The most steps with the shortest limit: a busy machine only makes the same attempt later still.
    const lateCodes: Array<string | undefined> = [];
    const late = await authorCapability({
      task: { kind: 'mask', sentence: 'Mask the blue corner badge while keeping the product clear.', regionBound: { scope: 'corners', maxChangedFraction: 0.06 } },
      samples,
      heldOut,
      limits: { maxAttempts: 2, maxFuel: 60_000_000, maxMilliseconds: 10 },
      openSandbox: (def) => openNodeCapabilitySandbox(def),
      author: async (req) => { lateCodes.push(req.previousAttempt?.runtimeError?.code); return { source: `${fuelExhaustSource}${' '.repeat(req.attempt)}` }; },
    });
    expect(late.status).toBe('refused');
    expect(lateCodes[1]).toBe('capability-deadline-exceeded');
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

  it.skipIf(!HAS_SMB_CMYK_LOCKER)('decodes the profiled CMYK locker photo without temporary files', async () => {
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
      expect(await readdir(privateTmp)).toEqual([]);
    } finally {
      if (previousTmpdir === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previousTmpdir;
      await rm(work, { recursive: true, force: true });
    }
  }, 30_000);

  it('documents pipe-only CMYK intake and the separate Chromium fallback in CLI help', () => {
    expect(CAPABILITY_AUTHOR_HELP).toMatch(/CMYK.*Pillow.*pipes/);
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
