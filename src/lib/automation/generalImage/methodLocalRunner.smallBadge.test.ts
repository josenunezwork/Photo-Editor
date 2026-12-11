import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import { localMethodCatalog, localMethodIdentity } from './methodLocalCatalog';

// A reconstruction with no photo: a 2400x1800 studio frame, one product, and a detached corner badge measuring
// 1.77% of the product (202x124 at 52,52), the shape the remove-logo photos' release retry held as `detached-ink-islands`.
const W = 2400, H = 1800;
const BADGE = { x: 52, y: 52, w: 202, h: 124 } as const;
// 1300x1088 = 1,414,400 px; the badge is 25,048 px = 1.77% of it.
const PRODUCT = { x: 550, y: 356, w: 1300, h: 1088 } as const;
const BACKDROP = [248, 248, 248] as const;

async function studio(badge: false | readonly [number, number, number]): Promise<LocalMethodSource> {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const inProduct = x >= PRODUCT.x && x < PRODUCT.x + PRODUCT.w && y >= PRODUCT.y && y < PRODUCT.y + PRODUCT.h;
    const inBadge = badge && x >= BADGE.x && x < BADGE.x + BADGE.w && y >= BADGE.y && y < BADGE.y + BADGE.h;
    rgba.set(inBadge ? [...badge, 255] : inProduct ? [76, 108, 142, 255] : [...BACKDROP, 255], (y * W + x) * 4);
  }
  const pixelDigest = await sha256Bytes(rgba);
  return {
    width: W, height: H, rgba, identity: `small-badge-${String(badge)}`, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
    // The set learned a logo and this photo matches none: the badge is not a learned mark.
    markEvidence: { width: W, height: H, pixelDigest, setLearnedLogos: true },
  };
}

// The white studio Look of `methodLocalRunner.test.ts`, copied so this file does not run that suite.
async function whiteMethod() {
  const catalog = await localMethodCatalog();
  return {
    schema: 'general-image-method-v6', name: 'White studio', purpose: 'White background and centred product', appliesWhen: 'One complete product', excludes: 'Ambiguous scenes', guidance: '', parameters: [], referenceSlots: [],
    artifact: { kind: 'recipe', execution: 'device-local', capabilityRevision: catalog.revision, referenceProfileDigest: null,
      targetProfile: { width: 120, height: 120, background: '#ffffff', tone: { mode: 'preserve' }, shadow: 'keep' }, limits: catalog.limits,
      helpers: [
        { ...await localMethodIdentity('subject-evidence'), policy: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('frame-subject'), margin: 0.1 },
        { ...await localMethodIdentity('background-fill'), mode: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('shadow'), preserve: true },
      ], recipe: { id: 'white', name: 'White', description: 'Local studio', loop: 'product-cleanup', tags: [], steps: [{ type: 'fit-to-window' }] },
      checks: [
        { ...await localMethodIdentity('subject-position'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.025 },
        { ...await localMethodIdentity('subject-fill'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.04 },
        { ...await localMethodIdentity('background-evenness'), scope: 'background', unit: 'channel-rms', required: true, maximum: 4 },
        { ...await localMethodIdentity('source-preservation'), scope: 'subject', unit: 'fraction', required: true, maximum: 0 },
        { ...await localMethodIdentity('output-size'), scope: 'output', unit: 'pixels', required: true },
      ], onCheckFailure: 'needs-check' },
  };
}

async function look(policy?: 'remove') {
  const base = await whiteMethod();
  return {
    ...base,
    artifact: {
      ...base.artifact, ...(policy ? { logos: { policy } } : {}),
      targetProfile: { ...base.artifact.targetProfile, width: 600, height: 600, background: '#ffffff' }, maxEnlargement: 1.25,
    },
  };
}

function worstOffWhite(out: { rgba: Uint8Array; width: number; height: number }, x0: number, y0: number, x1: number, y1: number) {
  let worst = 0;
  for (let y = Math.max(0, y0); y < Math.min(out.height, y1); y++) for (let x = Math.max(0, x0); x < Math.min(out.width, x1); x++) {
    const p = (y * out.width + x) * 4;
    worst = Math.max(worst, 255 - out.rgba[p]!, 255 - out.rgba[p + 1]!, 255 - out.rgba[p + 2]!);
  }
  return worst;
}

// Grey ink reproduces the release hold (`detached-ink-islands`); a saturated red one was held as `adjacent-text-or-marks`.
const BADGES = [{ ink: [60, 60, 60] as const, before: 'detached-ink-islands' }, { ink: [200, 30, 40] as const, before: 'adjacent-text-or-marks' }];

describe('a sub-2% detached corner badge on a Look that sets corner marks aside', () => {
  it('release retry of a remove Look: written with the badge-free placement and the badge area at background', async () => {
    const keep = await look();
    const plain = await runLocalMethod(keep, await studio(false), {}, undefined, { releaseRetryOfRemoveLook: true });
    expect(plain.status).toBe('checks-passed');
    if (plain.status !== 'checks-passed') return;
    for (const { ink } of BADGES) {
      const run = await runLocalMethod(keep, await studio(ink), {}, undefined, { releaseRetryOfRemoveLook: true });
      expect(run.receipt.failures ?? [], ink.join()).toEqual([]);
      expect(run.status, ink.join()).toBe('checks-passed');
      expect(run.receipt.subject?.cornerMarksSetAside, ink.join()).toBe(1);
      if (run.status !== 'checks-passed') continue;
      // The badge no longer widens the product bounds: placement equals the badge-free photo's.
      expect(run.candidate.transform, ink.join()).toEqual(plain.candidate.transform);
      // No ghost where the badge was: its box mapped into the output, and the frame corner, are at the white background.
      const t = run.candidate.transform;
      const out = run.candidate.preview, k = out.width / run.candidate.width;
      const x1 = Math.ceil(((BADGE.x + BADGE.w) * t.scale + t.translateX) * k), y1 = Math.ceil(((BADGE.y + BADGE.h) * t.scale + t.translateY) * k);
      // At this placement the badge's own box falls outside the frame; the frame's top-left corner is checked too.
      expect(x1 <= 0 || y1 <= 0, ink.join()).toBe(true);
      expect(worstOffWhite(out, 0, 0, Math.round(out.width * 0.1), Math.round(out.height * 0.1)), ink.join()).toBeLessThanOrEqual(3);
    }
  }, 120_000);

  it('a Look that keeps logos holds the same photo exactly as before', async () => {
    const run = await runLocalMethod(await look(), await studio(BADGES[0]!.ink));
    expect(run.status).toBe('needs-check');
    expect(run.receipt.failures).toEqual(['detached-ink-islands']);
    expect(run.receipt.subject?.cornerMarksSetAside).toBeUndefined();
  }, 120_000);

  it('a remove Look with no learned mark still refuses the unlearned corner ink as logo-uncertain', async () => {
    const run = await runLocalMethod(await look('remove'), await studio(BADGES[0]!.ink));
    expect(run.receipt.failures).toEqual(['logo-uncertain']);
    expect((await runLocalMethod(await look('remove'), await studio(false))).status).toBe('checks-passed');
  }, 120_000);
});
