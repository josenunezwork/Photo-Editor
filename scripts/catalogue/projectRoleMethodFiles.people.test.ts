import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { roleMethodFileReader } from './projectRoleMethodFiles';

// Generated (not shop) photos decoded without a browser, so the real people model runs on them.
vi.mock('../marketplaceBatch/decode', () => ({
  startBrowserColorDecoder: async () => ({ close: async () => undefined }),
  decodeSourceSrgb: async (raw: Uint8Array) => {
    const image = jpeg.decode(raw, { useTArray: true });
    return { ok: true, source: { width: image.width, height: image.height, rgba: new Uint8Array(image.data) } };
  },
}));

const FIXTURES = new URL('../../src/ui/canvas/segmentation-lazy/__fixtures__/generated-products/', import.meta.url);
// The app's verdicts (projectPhotoPeopleV1, see projectPhotoPeople.generated.test.ts) for each generated photo.
const APP_VERDICTS: ReadonlyArray<readonly [string, 'clear' | 'detected']> = [
  ['w03-sneaker', 'clear'], ['w05-bottle', 'clear'], ['w06-backpack', 'clear'], ['w07-lamp', 'clear'],
  ['w10-two-bottles', 'clear'], ['w08-person-tote', 'detected'], ['w09-person-headphones', 'detected'],
];

let dir = null as string | null;
afterAll(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });

describe('role method CLI people check agrees with the app on the generated photos', () => {
  it.each(APP_VERDICTS)('%s is %s', async (name, expected) => {
    if (!dir) {
      dir = await mkdtemp(join(tmpdir(), 'role-people-'));
      await mkdir(join(dir, 'in'));
      for (const [photo] of APP_VERDICTS) await copyFile(new URL(`${photo}.jpg`, FIXTURES), join(dir, 'in', `${photo}.jpg`));
    }
    expect(readFileSync(new URL(`${name}.jpg`, FIXTURES)).byteLength).toBeGreaterThan(0);
    const reader = roleMethodFileReader(join(await import('node:fs/promises').then(m => m.realpath(dir!)), 'in'));
    try {
      const row = await reader.read(`${name}.jpg`);
      expect(row.peopleChecked).toBe(expected);
    } finally { await reader.close(); }
  }, 120_000);
});
