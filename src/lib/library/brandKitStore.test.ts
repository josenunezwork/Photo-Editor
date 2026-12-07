import { beforeAll, describe, expect, it } from 'vitest';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import {
  BRAND_KIT_LIMITS,
  BRAND_KIT_SCHEMA,
  BRAND_KITS_STORAGE_KEY,
  brandKitFileName,
  deleteBrandKit,
  normalizeBrandKitSwatches,
  parseBrandKitFile,
  readBrandKits,
  saveBrandKit,
  serializeBrandKitFile,
  validateBrandKit,
} from './brandKitStore';

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: key => data.get(key) ?? null,
    key: index => [...data.keys()][index] ?? null,
    removeItem: key => { data.delete(key); },
    setItem: (key, value) => { data.set(key, String(value)); },
  };
}

let lookText = '';
beforeAll(async () => {
  const version = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS, name: 'Pure white', request: 'White background' });
  lookText = `${JSON.stringify(version.definition, null, 2)}\n`;
});

const input = () => ({ name: 'Storefront A', swatches: ['#FFFFFF', 'f4f3ef'], lookName: 'Pure white', lookText });

describe('brandKitStore', () => {
  it('creates, lists, updates and deletes a kit without touching other entries', () => {
    const storage = memoryStorage();
    const created = saveBrandKit(input(), storage, 1_000);
    expect(created.status).toBe('saved');
    if (created.status !== 'saved') return;
    expect(created.kit.swatches).toEqual(['#ffffff', '#f4f3ef']);
    const second = saveBrandKit({ ...input(), name: 'Storefront B' }, storage, 2_000);
    expect(second.status).toBe('saved');

    let read = readBrandKits(storage);
    expect(read.status === 'ok' && read.kits.map(kit => kit.name)).toEqual(['Storefront B', 'Storefront A']);
    expect(read.status === 'ok' && read.revision).toBe(2);

    const updated = saveBrandKit({ ...input(), id: created.kit.id, name: 'Storefront A — white' }, storage, 3_000);
    expect(updated.status === 'saved' && updated.kit).toMatchObject({ id: created.kit.id, createdAt: 1_000, updatedAt: 3_000 });

    expect(deleteBrandKit(created.kit.id, storage).status).toBe('deleted');
    read = readBrandKits(storage);
    expect(read.status === 'ok' && read.kits.map(kit => kit.name)).toEqual(['Storefront B']);
    expect(deleteBrandKit(created.kit.id, storage).status).toBe('missing');
  });

  it('refuses invalid names, swatches and looks, and bounds the kit count', () => {
    const storage = memoryStorage();
    expect(saveBrandKit({ ...input(), name: '   ' }, storage).status).toBe('invalid');
    expect(saveBrandKit({ ...input(), swatches: ['#12345'] }, storage).status).toBe('invalid');
    expect(saveBrandKit({ ...input(), swatches: Array.from({ length: 9 }, (_, i) => `#00000${i}`) }, storage).status).toBe('invalid');
    expect(saveBrandKit({ ...input(), lookText: '{"schema":"general-image-method-v5"}' }, storage).status).toBe('invalid');
    expect(saveBrandKit({ ...input(), lookText: 'x'.repeat(BRAND_KIT_LIMITS.maxLookBytes + 1) }, storage).status).toBe('invalid');
    expect(storage.getItem(BRAND_KITS_STORAGE_KEY)).toBeNull();

    const many = memoryStorage();
    for (let i = 0; i < BRAND_KIT_LIMITS.maxKits; i += 1) expect(saveBrandKit({ ...input(), name: `Kit ${i}` }, many).status).toBe('saved');
    expect(saveBrandKit({ ...input(), name: 'One more' }, many).status).toBe('too-many');
  });

  it('keeps entries it cannot read, and refuses to write over an unreadable store', () => {
    const future = { schema: 'gimpshop-brand-kit-v2', id: 'bk-future00', extra: true };
    const storage = memoryStorage({ [BRAND_KITS_STORAGE_KEY]: JSON.stringify({ schema: 'gimpshop-brand-kits-v1', revision: 4, kits: [future] }) });
    const read = readBrandKits(storage);
    expect(read).toMatchObject({ status: 'ok', kits: [], unreadableCount: 1, revision: 4 });
    expect(saveBrandKit(input(), storage).status).toBe('saved');
    const stored = JSON.parse(storage.getItem(BRAND_KITS_STORAGE_KEY)!);
    expect(stored.kits[0]).toEqual(future);
    expect(stored.revision).toBe(5);

    const broken = memoryStorage({ [BRAND_KITS_STORAGE_KEY]: '{not json' });
    expect(readBrandKits(broken).status).toBe('unreadable');
    expect(saveBrandKit(input(), broken).status).toBe('unreadable');
    expect(deleteBrandKit('bk-anything1', broken).status).toBe('unreadable');
    expect(broken.getItem(BRAND_KITS_STORAGE_KEY)).toBe('{not json');
  });

  it('validator refuses extra fields, uppercase swatches, bad ids and out-of-order times', () => {
    const storage = memoryStorage();
    const saved = saveBrandKit(input(), storage, 10);
    if (saved.status !== 'saved') throw new Error('save failed');
    const kit = saved.kit;
    expect(validateBrandKit(kit)).toEqual(kit);
    expect(validateBrandKit({ ...kit, path: '/Users/someone/photos' })).toBeNull();
    expect(validateBrandKit({ ...kit, apiKey: 'sk-test' })).toBeNull();
    expect(validateBrandKit({ ...kit, swatches: ['#FFFFFF'] })).toBeNull();
    expect(validateBrandKit({ ...kit, swatches: ['#ffffff', '#ffffff'] })).toBeNull();
    expect(validateBrandKit({ ...kit, id: '../x' })).toBeNull();
    expect(validateBrandKit({ ...kit, updatedAt: kit.createdAt - 1 })).toBeNull();
    expect(validateBrandKit({ ...kit, name: 'a\nb' })).toBeNull();
    expect(validateBrandKit({ ...kit, schema: 'gimpshop-brand-kit-v2' })).toBeNull();
  });

  it('round-trips a portable .brand-kit.json without ids, times, paths or credentials', () => {
    const storage = memoryStorage();
    const saved = saveBrandKit(input(), storage, 10);
    if (saved.status !== 'saved') throw new Error('save failed');
    const text = serializeBrandKitFile(saved.kit);
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(['lookName', 'lookText', 'name', 'schema', 'swatches']);
    expect(JSON.parse(text).schema).toBe(BRAND_KIT_SCHEMA);
    const parsed = parseBrandKitFile(text);
    expect(parsed).toEqual({ name: 'Storefront A', swatches: ['#ffffff', '#f4f3ef'], lookName: 'Pure white', lookText });
    expect(parseBrandKitFile(text.replace('"schema"', '"path": "/tmp/x",\n  "schema"'))).toBeNull();
    expect(parseBrandKitFile('{"schema":"gimpshop-brand-kit-v1"}')).toBeNull();
    expect(brandKitFileName('Storefront A — White!')).toBe('storefront-a-white.brand-kit.json');
    expect(normalizeBrandKitSwatches([' #ABCDEF ', '', 'abcdef'])).toEqual(['#abcdef']);
  });

  it('is never read by hosted sync code', () => {
    const hosted = import.meta.glob<string>(['/src/lib/hosted/*.ts', '!/src/lib/hosted/*.test.ts'], { query: '?raw', import: 'default', eager: true });
    expect(Object.keys(hosted).length).toBeGreaterThan(3);
    for (const [file, text] of Object.entries(hosted)) {
      expect({ file, hit: /brandKit|brand-kit|brandKits/i.test(text) }).toEqual({ file, hit: false });
    }
  });
});
