import { homedir } from 'node:os';
import { readdir } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import type { ForgeFamily, ForgeRecipe, ForgedCase } from '@/lib/automation/generalImage/layerProgramTypes';
import { readImageRgba } from './imageIo';
import { assertDevForgePhotoPath, forge, mulberry32, resolveSafeDevPhotoPath } from './forge';

export const DEFAULT_DEV_SMB_ROOT = `${homedir()}/Projects/Photo Editor/tests/fixtures/photos/smb`;
export const DEFAULT_DEV_STORES_ROOT = `${homedir()}/Projects/Photo Editor/tests/fixtures/photos/stores`;

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const ALLOWED_SMB_SUBDIRS = ['lockers', 'lockers-1000', 'mailboxes'] as const;

export interface DevPhotoInventory {
  readonly lockers: readonly string[];
  readonly lockers1000: readonly string[];
  readonly mailboxes: readonly string[];
  readonly periodic: readonly string[];
  readonly cleanCorner: readonly string[];
  readonly all: readonly string[];
}

function isPeriodicFilename(name: string): boolean {
  return /vented|louver|perforat|ribbed|horizontal-mailbox|vertical-style|rack-ladder|4c-/i.test(name);
}

/** Lists all development shop photos under `smbRoot` while strictly refusing any held-out folder. */
export async function listDevSmbPhotos(smbRoot = DEFAULT_DEV_SMB_ROOT): Promise<DevPhotoInventory> {
  assertDevForgePhotoPath(smbRoot);
  const root = resolve(smbRoot);
  const byDir: Record<typeof ALLOWED_SMB_SUBDIRS[number], string[]> = {
    lockers: [],
    'lockers-1000': [],
    mailboxes: [],
  };
  for (const sub of ALLOWED_SMB_SUBDIRS) {
    const dir = join(root, sub);
    assertDevForgePhotoPath(dir);
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!IMAGE_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue;
      const full = join(dir, entry.name);
      assertDevForgePhotoPath(full);
      byDir[sub].push(full);
    }
    byDir[sub].sort();
  }
  const all = [...byDir.lockers, ...byDir['lockers-1000'], ...byDir.mailboxes];
  const periodic = all.filter(p => isPeriodicFilename(p));
  // 1000x1000 lockers and mailboxes without existing corner badges are clean candidates for badge/framing forging.
  const cleanCorner = [...byDir['lockers-1000'], ...byDir.lockers.filter(p => !/55-|57-|65-/.test(p))];
  return {
    lockers: byDir.lockers,
    lockers1000: byDir['lockers-1000'],
    mailboxes: byDir.mailboxes,
    periodic: periodic.length ? periodic : all,
    cleanCorner: cleanCorner.length ? cleanCorner : all,
    all,
  };
}

export interface ForgeCorpusSpec {
  readonly targetCount?: number;
  readonly seed?: number;
  readonly smbRoot?: string;
}

const DEFAULT_FAMILY_WEIGHTS: Readonly<Record<ForgeFamily, number>> = {
  'corner-badge': 22,
  'opaque-mark': 22,
  'periodic-mark': 18,
  'overlay-text': 22,
  'margin-caption': 18,
  'corner-specks': 14,
  'recolor-variant': 20,
  framing: 16,
  'corner-badge-framing': 12,
  straighten: 12,
  'cutout-background': 14,
  'masked-tone': 14,
};

/** Builds a deterministic ~204-recipe corpus balanced across all 12 forge families using DEV photos only. */
export function buildForgeRecipes(inventory: DevPhotoInventory, spec: ForgeCorpusSpec = {}): readonly ForgeRecipe[] {
  if (inventory.all.length === 0) throw new Error('No development photos available to build forged corpus.');
  const seed = spec.seed ?? 20261125;
  const rng = mulberry32(seed);
  const totalWeight = Object.values(DEFAULT_FAMILY_WEIGHTS).reduce((a, b) => a + b, 0);
  const targetCount = spec.targetCount ?? totalWeight;
  const scale = targetCount / totalWeight;

  const pickFrom = (pool: readonly string[], index: number) => {
    const source = pool.length > 0 ? pool : inventory.all;
    return source[index % source.length]!;
  };

  // Prefer higher-resolution (1000px) dev photos for recolor/framing/cutout/periodic so details match real work.
  const hiResLockers = inventory.lockers1000.length ? inventory.lockers1000 : inventory.lockers;
  const hiResAll = [...hiResLockers, ...inventory.mailboxes];
  const periodicPool = inventory.periodic.filter(p => p.includes('mailboxes') || p.includes('lockers-1000') || /92-|95-|97-/.test(p));
  const corners = ['bottom-right', 'top-right', 'bottom-left', 'top-left'] as const;
  const marks = ['price-tag', 'round-sticker', 'stock-label'] as const;

  const recipes: ForgeRecipe[] = [];
  let serial = 1;
  for (const [family, weight] of Object.entries(DEFAULT_FAMILY_WEIGHTS) as [ForgeFamily, number][]) {
    const count = Math.max(1, Math.round(weight * scale));
    for (let i = 0; i < count; i++) {
      const recipeSeed = (seed + serial * 7919) >>> 0;
      let photoPath: string;
      let params: Record<string, unknown> = {};
      switch (family) {
        case 'corner-badge':
          photoPath = pickFrom(inventory.cleanCorner, i * 3 + 1);
          params = { corner: corners[i % corners.length] };
          break;
        case 'opaque-mark':
          photoPath = pickFrom(hiResAll, i * 2);
          params = { mark: marks[i % marks.length] };
          break;
        case 'periodic-mark':
          photoPath = pickFrom(periodicPool.length ? periodicPool : inventory.periodic, i);
          params = { mark: marks[i % marks.length] };
          break;
        case 'overlay-text':
          photoPath = pickFrom(hiResAll, i * 2 + 1);
          params = {
            text: i % 2 === 0 ? 'SALE' : 'CUSTOM',
            color: i % 3 === 0 ? [26, 72, 218] : [226, 26, 42],
            alpha: 150 + (i % 4) * 15,
            angleDeg: i % 3 === 0 ? -16 : 0,
            dropShadow: i % 2 === 1,
          };
          break;
        case 'margin-caption':
          photoPath = pickFrom(hiResLockers, i);
          params = { side: i % 2 === 0 ? 'top' : 'bottom', text: i % 2 === 0 ? 'CUSTOM COLORS' : 'IN STOCK' };
          break;
        case 'corner-specks':
          photoPath = pickFrom(hiResLockers, i + 5);
          params = { count: 2 + (i % 4) };
          break;
        case 'recolor-variant':
          photoPath = pickFrom(hiResLockers, i * 2);
          params = {};
          break;
        case 'framing':
          photoPath = pickFrom(hiResLockers, i * 2 + 1);
          params = { margin: i % 2 === 0 ? 0.08 : 0.1 };
          break;
        case 'corner-badge-framing':
          photoPath = pickFrom(hiResLockers, i * 3);
          params = { margin: 0.08 };
          break;
        case 'straighten':
          photoPath = pickFrom(hiResAll, i * 3 + 2);
          params = { angleDeg: (i % 2 === 0 ? 1 : -1) * (2.0 + (i % 4) * 0.65) };
          break;
        case 'cutout-background':
          photoPath = pickFrom(hiResLockers, i + 3);
          params = {};
          break;
        case 'masked-tone':
          photoPath = pickFrom(hiResLockers, i + 7);
          params = { exposureMilliEv: i % 2 === 0 ? -650 : -500 };
          break;
      }
      void rng();
      assertDevForgePhotoPath(photoPath);
      recipes.push({
        id: `F${String(serial).padStart(3, '0')}-${family}-${String(i + 1).padStart(2, '0')}`,
        family,
        seed: recipeSeed,
        photoPath,
        params,
      });
      serial++;
    }
  }
  return recipes;
}

/** Loads images (cached per photo path) and materializes forged cases from a recipe list. */
export async function materializeForgedCases(recipes: readonly ForgeRecipe[]): Promise<readonly ForgedCase[]> {
  const imageCache = new Map<string, Awaited<ReturnType<typeof readImageRgba>>>();
  const cases: ForgedCase[] = [];
  for (const recipe of recipes) {
    const safePath = await resolveSafeDevPhotoPath(recipe.photoPath);
    let photo = imageCache.get(safePath);
    if (!photo) {
      photo = await readImageRgba(safePath);
      imageCache.set(safePath, photo);
    }
    cases.push(forge(photo, recipe));
  }
  return cases;
}

/** Lists real 12–16 MP store photos (outside held-out) for KT2 native detail-transfer tests. */
export async function listHighResStorePhotos(storesRoot = DEFAULT_DEV_STORES_ROOT, minPixels = 12_000_000): Promise<readonly string[]> {
  assertDevForgePhotoPath(storesRoot);
  const root = resolve(storesRoot);
  const preferred = [
    join(root, 'eatfishwife.com', 'albacore-tuna-with-soy-ginger-1-pack-1.jpg'),
    join(root, 'eatfishwife.com', 'fishwife-fish-knife-1.jpg'),
    join(root, 'www.studioneat.com', 'adapter-d1-1.jpg'),
    join(root, 'www.studioneat.com', 'adapter-d1-2.jpg'),
    join(root, 'www.studioneat.com', 'adapter-d1-3.jpg'),
    join(root, 'eatfishwife.com', 'little-sardines-1-pack-1.png'),
  ];
  const valid: string[] = [];
  for (const path of preferred) {
    try {
      const safe = await resolveSafeDevPhotoPath(path);
      const img = await readImageRgba(safe);
      if (img.width * img.height >= minPixels) valid.push(safe);
    } catch {
      // Skip unavailable store fixtures cleanly.
    }
  }
  return valid;
}
