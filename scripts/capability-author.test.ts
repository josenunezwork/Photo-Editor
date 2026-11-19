import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import {
  authorCapability,
  type CapabilityAuthoringSample,
} from '@/lib/automation/generalImage/capability/capabilityAuthoring';
import {
  parseSavedCapabilityJson,
  verifyCapabilityProof,
  type CapabilityNamedPhoto,
} from '@/lib/automation/generalImage/capability/capabilityProof';
import {
  CORNER_LOGO_CAPABILITY,
  RED_OVERLAY_CAPABILITY,
} from '@/lib/automation/generalImage/capability/capabilityTestFixtures';

import { openNodeCapabilitySandbox } from './catalogue/capabilityNodeSandbox';
import { runCapabilityAuthorCli } from './capability-author';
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

function drawBadgePhoto(rgba: Uint8Array, width: number, height: number, withBadge: boolean): void {
  // Neutral grey product in centre.
  for (let y = 8; y < 22; y += 1) {
    for (let x = 8; x < 22; x += 1) {
      const p = (y * width + x) * 4;
      rgba[p] = 140;
      rgba[p + 1] = 140;
      rgba[p + 2] = 140;
      rgba[p + 3] = 255;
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

describe('capability-author CLI and Node sandbox integration', () => {
  it('runs the CLI over a folder of PNGs with a scripted candidates file, prints one line per attempt and proof path, and writes a verifiable saved proof', async () => {
    const work = await mkdtemp(join(tmpdir(), 'gimpshop-capauthor-cli-'));
    try {
      const photosDir = join(work, 'photos');
      const { mkdir } = await import('node:fs/promises');
      await mkdir(photosDir, { recursive: true });

      const files = [
        { name: '01-badge.png', badge: true },
        { name: '02-clean.png', badge: false },
        { name: '03-badge.png', badge: true },
        { name: '04-clean.png', badge: false },
      ];
      for (const f of files) {
        const buf = makePngBuffer(32, 32, (rgba) => drawBadgePhoto(rgba, 32, 32, f.badge));
        await writeFile(join(photosDir, f.name), buf);
      }

      const candidatesPath = join(work, 'candidates.json');
      await writeFile(
        candidatesPath,
        JSON.stringify({
          candidates: [
            // Attempt 1: forbidden global `fetch` -> compile error.
            { source: 'function run(photo, std, summary) { fetch("http://localhost"); return std.u8(photo.width * photo.height); }' },
            // Attempt 2: valid program passing samples and held-out.
            { source: GOOD_BADGE_SOURCE },
          ],
        }),
        'utf8',
      );

      const taskPath = join(work, 'task.json');
      await writeFile(
        taskPath,
        JSON.stringify({
          kind: 'mask',
          sentence: 'Mask the blue badge in the bottom-right corner while keeping the grey product clear.',
          capabilityId: 'cap-cli-blue-badge',
          name: 'Ignore Blue Badge',
          regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
          sampleCount: 2,
          maxAttempts: 4,
          expectedByFile: {
            '01-badge.png': {
              mustCoverBoxes: [{ x: 25, y: 27, width: 6, height: 4 }],
              mustStayClearBoxes: [{ x: 8, y: 8, width: 14, height: 14 }],
            },
            '02-clean.png': { expectEmpty: true },
            '03-badge.png': {
              mustCoverBoxes: [{ x: 25, y: 27, width: 6, height: 4 }],
              mustStayClearBoxes: [{ x: 8, y: 8, width: 14, height: 14 }],
            },
            '04-clean.png': { expectEmpty: true },
          },
        }),
        'utf8',
      );

      const outPath = join(work, 'out', 'proof.json');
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
      expect(res.proofPath).not.toBeNull();
      // One line per attempt (2 attempts) + final proof path line.
      expect(stdoutLines).toHaveLength(3);
      expect(stdoutLines[0]).toMatch(/^attempt 1\/4: refused /);
      expect(stdoutLines[1]).toMatch(/^attempt 2\/4: proven /);
      expect(stdoutLines[2]).toBe(`proof: ${res.proofPath}`);

      const rawProof = await readFile(res.proofPath!, 'utf8');
      const saved = parseSavedCapabilityJson(rawProof);
      expect(saved).not.toBeNull();

      // Re-verify the written proof file against the photos on disk with the real Node sandbox.
      const loadedPhotos: CapabilityNamedPhoto[] = [];
      for (const f of files) {
        const raw = await readFile(join(photosDir, f.name));
        const dec = decodeSource(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
        expect(dec.ok).toBe(true);
        if (!dec.ok) throw new Error(dec.reason);
        loadedPhotos.push({ id: f.name, width: dec.source.width, height: dec.source.height, rgba: dec.source.rgba });
      }
      const verified = await verifyCapabilityProof(saved!, loadedPhotos, {
        openSandbox: (def) => openNodeCapabilitySandbox(def),
      });
      expect(verified.status).toBe('valid');
      expect(verified.valid).toBe(true);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  it('refuses fuel-exhausting and wall-clock-exceeding attempts in the real Node child sandbox and proves a later attempt', async () => {
    const makePhoto = (id: string, badge: boolean): CapabilityNamedPhoto => {
      const rgba = new Uint8Array(32 * 32 * 4).fill(255);
      drawBadgePhoto(rgba, 32, 32, badge);
      return { id, width: 32, height: 32, rgba };
    };

    const samples: CapabilityAuthoringSample[] = [
      {
        photo: makePhoto('s1', true),
        expected: {
          kind: 'mask',
          mustCoverBoxes: [{ x: 25, y: 27, width: 6, height: 4 }],
          mustStayClearBoxes: [{ x: 8, y: 8, width: 14, height: 14 }],
        },
      },
      { photo: makePhoto('s2', false), expected: { kind: 'mask', expectEmpty: true } },
    ];
    const heldOut: CapabilityAuthoringSample[] = [
      {
        photo: makePhoto('h1', true),
        expected: {
          kind: 'mask',
          mustCoverBoxes: [{ x: 25, y: 27, width: 6, height: 4 }],
          mustStayClearBoxes: [{ x: 8, y: 8, width: 14, height: 14 }],
        },
      },
      { photo: makePhoto('h2', false), expected: { kind: 'mask', expectEmpty: true } },
    ];

    // Attempt 1 burns through maxFuel immediately via an infinite loop.
    const fuelExhaustSource = `
function run(photo, std, summary) {
  let k = 0;
  while (1 === 1) {
    k = (k + 1) | 0;
  }
  return std.u8(photo.width * photo.height);
}
`.trim();

    // Attempt 2 allocates zero memory inside the loop and stays within maxFuel while exceeding maxMilliseconds.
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
        if (req.attempt === 1) {
          return { source: fuelExhaustSource };
        }
        if (req.attempt === 2) {
          return { source: slowTimeoutSource };
        }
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
      const { mkdir } = await import('node:fs/promises');
      await mkdir(photosDir, { recursive: true });
      await writeFile(join(photosDir, '01-badge.png'), makePngBuffer(32, 32, (r) => drawBadgePhoto(r, 32, 32, true)));
      await writeFile(join(photosDir, '02-clean.png'), makePngBuffer(32, 32, (r) => drawBadgePhoto(r, 32, 32, false)));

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
            '01-badge.png': {
              mustCoverBoxes: [{ x: 25, y: 27, width: 6, height: 4 }],
              mustStayClearBoxes: [{ x: 8, y: 8, width: 14, height: 14 }],
            },
            '02-clean.png': { expectEmpty: true },
          },
        }),
        'utf8',
      );
      const outPath = join(work, 'out', 'unproven.json');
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

  it('refuses CLI execution when --out lies inside --photos', async () => {
    const work = await mkdtemp(join(tmpdir(), 'gimpshop-capauthor-badout-'));
    try {
      const photosDir = join(work, 'photos');
      const { mkdir } = await import('node:fs/promises');
      await mkdir(photosDir, { recursive: true });
      const stderr: string[] = [];
      const res = await runCapabilityAuthorCli(
        [
          '--photos', photosDir,
          '--candidates', join(work, 'c.json'),
          '--task', join(work, 't.json'),
          '--out', join(photosDir, 'proof.json'),
        ],
        { stdout: () => {}, stderr: (l) => stderr.push(l) },
      );
      expect(res.exitCode).toBe(1);
      expect(stderr.join('\n')).toContain('outside the input photos directory');
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });
});

/**
 * Real-photo authoring tests on the owner's SMB shop catalogue. Skips cleanly when the local
 * fixture folder does not exist (e.g. CI without private photo fixtures).
 */
describe.skipIf(!HAS_SMB_FIXTURES)('capability authoring on real SMB shop photos', () => {
  async function loadSortedMailboxPhotos(): Promise<readonly CapabilityNamedPhoto[]> {
    const files = (await readdir(SMB_MAILBOXES_DIR))
      .filter((name) => /\.(jpe?g|png)$/iu.test(name))
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const photos: CapabilityNamedPhoto[] = [];
    for (const file of files) {
      const bytes = await readFile(join(SMB_MAILBOXES_DIR, file));
      const dec = decodeSource(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      if (!dec.ok) throw new Error(`Failed to decode SMB photo '${file}': ${dec.reason}`);
      photos.push(Object.freeze({
        id: file,
        width: dec.source.width,
        height: dec.source.height,
        rgba: dec.source.rgba,
      }));
    }
    return Object.freeze(photos);
  }

  /**
   * Independent pixel-level ground-truth helper for the `MAILBOXES` bottom-right corner mark:
   * finds dark non-white ink pixels in the bottom-right corner band (`x >= 68%`, `y >= 88%`) and
   * extracts tight bounding boxes over non-white corner ink, protecting the entire product frame
   * (`y < 82%` and `x < 64%`) as must-stay-clear.
   */
  function buildCornerMarkExpectation(photo: CapabilityNamedPhoto): CapabilityAuthoringSample {
    const { width, height, rgba, id } = photo;
    // Known mailbox photos without an isolated repeated MAILBOXES™ corner mark (per selfcap report §7.4):
    // 04 and 39 have adjacent grey baseline text ("All Aluminum Construction") touching the corner patch;
    // 11 has no corner mark; 40 carries SALSBURY (unique inside mailboxes/).
    const noRepeatedCornerMark = id.startsWith('04-')
      || id.startsWith('11-')
      || id.startsWith('39-')
      || id.startsWith('40-');
    if (noRepeatedCornerMark) {
      return {
        photo,
        expected: { kind: 'mask', expectEmpty: true },
      };
    }

    // Locate dense dark-ink tiles inside the bottom-right MAILBOXES trademark band (x >= 72%, y >= 94%)
    // so cover-required measures real logo coverage without accidentally sampling the product above it.
    const xStart = Math.floor(width * 0.72);
    const yStart = Math.floor(height * 0.94);
    const tile = 8;
    const coverBoxes: Array<{ x: number; y: number; width: number; height: number }> = [];
    for (let ty = yStart; ty + tile <= height; ty += tile) {
      for (let tx = xStart; tx + tile <= width; tx += tile) {
        let darkPx = 0;
        for (let y = ty; y < ty + tile; y += 1) {
          for (let x = tx; x < tx + tile; x += 1) {
            const p = (y * width + x) * 4;
            if (rgba[p]! < 180 || rgba[p + 1]! < 180 || rgba[p + 2]! < 180) {
              darkPx += 1;
            }
          }
        }
        if (darkPx >= tile * tile * 0.65 && coverBoxes.length < 24) {
          coverBoxes.push({ x: tx, y: ty, width: tile, height: tile });
        }
      }
    }
    if (coverBoxes.length === 0) {
      return { photo, expected: { kind: 'mask', expectEmpty: true } };
    }
    return {
      photo,
      expected: {
        kind: 'mask',
        mustCoverBoxes: coverBoxes,
        mustStayClearBoxes: [
          { x: 0, y: 0, width, height: Math.floor(height * 0.80) },
          { x: 0, y: Math.floor(height * 0.80), width: Math.floor(width * 0.64), height: height - Math.floor(height * 0.80) },
        ],
      },
    };
  }

  /**
   * Independent ground-truth helper for the red promotional overlay text (`02`, `03`, `04`, `38`, `39`):
   * extracts high-chroma coral-red text pixels (`r >= 175, r - g >= 55, r - b >= 55`) for positive photos
   * and expects an empty mask on all other 38 mailboxes.
   */
  function buildRedOverlayExpectation(photo: CapabilityNamedPhoto): CapabilityAuthoringSample {
    const { width, height, rgba, id } = photo;
    const isRedOverlay = id.startsWith('02-')
      || id.startsWith('03-')
      || id.startsWith('04-')
      || id.startsWith('38-')
      || id.startsWith('39-');
    if (!isRedOverlay) {
      return { photo, expected: { kind: 'mask', expectEmpty: true } };
    }

    // Find tight stroke boxes inside the bright coral-red overlay letters, plus clean corners/borders as clear boxes.
    const coverBoxes: Array<{ x: number; y: number; width: number; height: number }> = [];
    const tile = 16;
    for (let ty = 0; ty + tile <= height; ty += tile) {
      for (let tx = 0; tx + tile <= width; tx += tile) {
        let strongRed = 0;
        for (let y = ty; y < ty + tile; y += 1) {
          for (let x = tx; x < tx + tile; x += 1) {
            const p = (y * width + x) * 4;
            const r = rgba[p]!;
            const g = rgba[p + 1]!;
            const b = rgba[p + 2]!;
            if (r >= 175 && r - g >= 55 && r - b >= 55 && Math.abs(g - b) <= 18) {
              strongRed += 1;
            }
          }
        }
        // Only tiles densely inside a red stroke (keeps box expectation faithful to the diagonal strokes).
        if (strongRed >= tile * tile * 0.85 && coverBoxes.length < 16) {
          coverBoxes.push({ x: tx, y: ty, width: tile, height: tile });
        }
      }
    }
    return {
      photo,
      expected: {
        kind: 'mask',
        mustCoverBoxes: coverBoxes,
        mustStayClearBoxes: [
          // Top-left white studio corner must stay completely unmasked.
          { x: 0, y: 0, width: Math.floor(width * 0.12), height: Math.floor(height * 0.12) },
        ],
      },
    };
  }

  it('authors and proves the corner-logo spike capability on real SMB mailbox photos (sorted sample/held-out split)', async () => {
    const photos = await loadSortedMailboxPhotos();
    expect(photos.length).toBeGreaterThanOrEqual(10);

    const all = photos.map(buildCornerMarkExpectation);
    const splitIndex = Math.floor(all.length / 2);
    const samples = all.slice(0, splitIndex);
    const heldOut = all.slice(splitIndex);

    const authored = await authorCapability({
      task: {
        kind: 'mask',
        sentence: CORNER_LOGO_CAPABILITY.description,
        capabilityId: CORNER_LOGO_CAPABILITY.capabilityId,
        name: CORNER_LOGO_CAPABILITY.name,
        useSetSummary: true,
        regionBound: CORNER_LOGO_CAPABILITY.regionBound,
      },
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
          // Attempt 1 under-detects (empty mask), forcing feedback and retry.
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
    expect(authored.proof.samples).toHaveLength(samples.length);
    expect(authored.proof.heldOut).toHaveLength(heldOut.length);
    expect(authored.proof.samples.every((r) => r.passed)).toBe(true);
    expect(authored.proof.heldOut.every((r) => r.passed)).toBe(true);

    const verified = await verifyCapabilityProof(
      authored.saved!,
      { samples, heldOut },
      { openSandbox: (def) => openNodeCapabilitySandbox(def) },
    );
    expect(verified.status).toBe('valid');
    expect(verified.valid).toBe(true);
  }, 60_000);

  it('authors and proves the red-overlay-text spike capability on real SMB mailbox photos (sorted sample/held-out split)', async () => {
    const photos = await loadSortedMailboxPhotos();
    const all = photos.map(buildRedOverlayExpectation);
    const splitIndex = Math.floor(all.length / 2);
    const samples = all.slice(0, splitIndex);
    const heldOut = all.slice(splitIndex);

    const authored = await authorCapability({
      task: {
        kind: 'mask',
        sentence: RED_OVERLAY_CAPABILITY.description,
        capabilityId: RED_OVERLAY_CAPABILITY.capabilityId,
        name: RED_OVERLAY_CAPABILITY.name,
        useSetSummary: false,
        regionBound: RED_OVERLAY_CAPABILITY.regionBound,
      },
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
          // Attempt 1 has a compile error (string literal), exercising compiler feedback -> retry.
          return { source: 'function run(photo, std, summary) { const bad = "red"; return std.u8(photo.width * photo.height); }' };
        }
        return { source: RED_OVERLAY_CAPABILITY.source };
      },
    });

    expect(authored.status).toBe('proven');
    expect(authored.proof.attemptsUsed).toBe(2);
    expect(authored.saved).not.toBeNull();
    expect(authored.proof.samples).toHaveLength(samples.length);
    expect(authored.proof.heldOut).toHaveLength(heldOut.length);
    expect(authored.proof.samples.every((r) => r.passed)).toBe(true);
    expect(authored.proof.heldOut.every((r) => r.passed)).toBe(true);

    const verified = await verifyCapabilityProof(
      authored.saved!,
      { samples, heldOut },
      { openSandbox: (def) => openNodeCapabilitySandbox(def) },
    );
    expect(verified.status).toBe('valid');
    expect(verified.valid).toBe(true);
  }, 60_000);
});
