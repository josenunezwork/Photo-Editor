import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildSceneSpecs, generateHiddenRunScenes, refuseHeldoutPath, SCALE_COUNT, SCALE_START, SCALE_STEP } from './makeScenes.mjs';

const TMP_ROOT = join(process.cwd(), '.tmp/bench/hiddenRun-test');

afterEach(() => {
  if (existsSync(TMP_ROOT)) rmSync(TMP_ROOT, { recursive: true, force: true });
});

describe('hiddenRun makeScenes generator', () => {
  it('plans exactly 3,600 unique synthetic scenes (15 scenes x 3 backdrops x 80 scales)', () => {
    const specs = buildSceneSpecs();
    expect(specs).toHaveLength(15 * 3 * SCALE_COUNT);
    expect(specs).toHaveLength(3600);
    expect(specs[0]!.scale).toBe(SCALE_START);
    expect(specs[specs.length - 1]!.scale).toBeCloseTo(SCALE_START + (SCALE_COUNT - 1) * SCALE_STEP, 6);
    expect(specs[specs.length - 1]!.scale).toBe(2.975);
    expect(new Set(specs.map(s => s.fileName)).size).toBe(3600);
  });

  it('refuses paths containing holdout or heldout', () => {
    expect(() => refuseHeldoutPath('.tmp/holdout/scenes')).toThrow(/refusing held-out/i);
    expect(() => refuseHeldoutPath('.tmp/heldout-scenes')).toThrow(/refusing held-out/i);
    expect(() => refuseHeldoutPath('.tmp/hold-out/x')).toThrow(/refusing held-out/i);
  });

  it('refuses an existing directory and writes valid JPEGs to a new directory', async () => {
    const existing = join(TMP_ROOT, 'already-there');
    mkdirSync(existing, { recursive: true });
    await expect(generateHiddenRunScenes(existing, { limit: 1, quiet: true })).rejects.toThrow(/already exists/i);

    const fresh = join(TMP_ROOT, 'fresh');
    const result = await generateHiddenRunScenes(fresh, { limit: 2, workers: 1, quiet: true });
    expect(result.count).toBe(2);
    const specs = buildSceneSpecs();
    for (let i = 0; i < 2; i += 1) {
      const bytes = readFileSync(join(fresh, specs[i]!.fileName));
      // JPEG SOI marker (0xFF 0xD8).
      expect(bytes[0]).toBe(0xff);
      expect(bytes[1]).toBe(0xd8);
    }
  });
});
