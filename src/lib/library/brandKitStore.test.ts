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
    expect(validateBrandKit({ ...kit, path: '/Users/person/photos' })).toBeNull();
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
    for (const [file, source] of Object.entries(hosted)) {
      // Erasing this device's data names the logo database to delete it; nothing there may read it.
      const text = file.endsWith('/localPrivacy.ts') ? source.replace("  'gimpshop-brand-kits',\n", '') : source;
      expect({ file, hit: /brandKit|brand-kit|brandKits/i.test(text) }).toEqual({ file, hit: false });
    }
  });

  const logo = { id: 'bl-0123456789abcdef', width: 640, height: 200, bytes: 9_000 };
  const dark = { ...logo, id: 'bl-fedcba9876543210' };
  const fonts = { heading: 'Impact, "Arial Black", sans-serif', body: 'Inter, system-ui, sans-serif' };

  it('loads and re-saves a kit from before logos and fonts byte for byte', () => {
    const old = { schema: BRAND_KIT_SCHEMA, id: 'bk-0123456789abcdef', name: 'Old', createdAt: 5, updatedAt: 5, swatches: ['#ffffff'], lookName: 'Pure white', lookText };
    const text = JSON.stringify({ schema: 'gimpshop-brand-kits-v1', revision: 1, kits: [old] });
    const storage = memoryStorage({ [BRAND_KITS_STORAGE_KEY]: text });
    const read = readBrandKits(storage);
    expect(read).toEqual({ status: 'ok', kits: [old], revision: 1, unreadableCount: 0 });
    expect(saveBrandKit(old, storage, 5).status).toBe('saved');
    expect(storage.getItem(BRAND_KITS_STORAGE_KEY)).toBe(text.replace('"revision":1', '"revision":2'));
  });

  it('keeps a kit without a look through storage, edits and a kit file, in a shape an older build keeps but does not show', () => {
    const storage = memoryStorage();
    const made = saveBrandKit({ name: 'Colors only', swatches: ['#c8452f'], logo, fonts }, storage, 1);
    if (made.status !== 'saved') throw new Error('save failed');
    expect(readBrandKits(storage)).toMatchObject({ kits: [made.kit], unreadableCount: 0 });
    // The build before this took an entry only with exactly these keys beside logo, logoDark and fonts; it kept any other as it was, uncounted as a kit.
    const stored = (JSON.parse(storage.getItem(BRAND_KITS_STORAGE_KEY)!) as { kits: Record<string, unknown>[] }).kits[0]!;
    const { logo: _logo, logoDark: _logoDark, fonts: _fonts, ...required } = stored;
    expect(Object.keys(required).sort()).not.toEqual(['createdAt', 'id', 'lookName', 'lookText', 'name', 'schema', 'swatches', 'updatedAt']);
    expect(stored.schema).toBe(BRAND_KIT_SCHEMA);

    const file = parseBrandKitFile(serializeBrandKitFile(made.kit));
    expect(file).toEqual({ name: 'Colors only', swatches: ['#c8452f'], fonts });

    const { id } = made.kit;
    expect(saveBrandKit({ ...input(), id }, storage, 2)).toMatchObject({ status: 'saved', kit: { lookName: 'Pure white', lookText, logo } });
    expect(saveBrandKit({ id, name: 'Renamed', swatches: [] }, storage, 3)).toMatchObject({ status: 'saved', kit: { lookText } });
    const cleared = saveBrandKit({ id, name: 'Renamed', swatches: [], lookName: null, lookText: null }, storage, 4);
    expect(cleared.status === 'saved' && ('lookName' in cleared.kit || 'lookText' in cleared.kit)).toBe(false);
    // Half a look is a damaged kit, not one without a look.
    expect(validateBrandKit({ ...made.kit, lookName: 'Pure white' })).toBeNull();
    expect(saveBrandKit({ name: 'Half', swatches: [], lookText }, storage).status).toBe('invalid');
  });

  it('keeps a logo and fonts through an edit that leaves them out, and names the logos a write stopped using', () => {
    const storage = memoryStorage();
    const made = saveBrandKit({ ...input(), logo, logoDark: dark, fonts }, storage, 1);
    if (made.status !== 'saved') throw new Error('save failed');
    expect(made.released).toEqual([]);
    const id = made.kit.id;
    const renamed = saveBrandKit({ ...input(), id, name: 'Renamed' }, storage, 2);
    expect(renamed).toMatchObject({ status: 'saved', released: [], kit: { logo, logoDark: dark, fonts } });
    const swapped = saveBrandKit({ ...input(), id, logo: { ...logo, id: 'bl-1111111111111111' }, fonts: null }, storage, 3);
    expect(swapped).toMatchObject({ status: 'saved', released: [logo.id] });
    expect(swapped.status === 'saved' && 'fonts' in swapped.kit).toBe(false);
    expect(deleteBrandKit(id, storage)).toEqual({ status: 'deleted', released: ['bl-1111111111111111', dark.id] });
  });

  it('refuses a logo or font outside its limits', () => {
    const saved = saveBrandKit({ ...input(), logo, fonts }, memoryStorage(), 10);
    if (saved.status !== 'saved') throw new Error('save failed');
    const { kit } = saved;
    expect(validateBrandKit(kit)).toEqual(kit);
    for (const bad of [
      null, undefined, { ...logo, id: '../x' }, { ...logo, width: BRAND_KIT_LIMITS.maxLogoDimension + 1 }, { ...logo, height: 0 },
      { ...logo, bytes: BRAND_KIT_LIMITS.maxLogoBytes + 1 }, { ...logo, fileName: 'logo.png' },
    ]) expect(validateBrandKit({ ...kit, logo: bad })).toBeNull();
    for (const bad of [
      null, {}, { heading: '' }, { heading: 'x'.repeat(BRAND_KIT_LIMITS.maxFontChars + 1) }, { body: 'Inter; color: red' }, { body: 'a\nb' },
      { body: 'url(https://example.com/f)' }, { body: 'Inter, "Open' }, { body: 'Inter !important' }, { body: 'Inter /* x */' }, { body: 'In\\74 er' }, { caption: 'Inter' },
    ]) expect(validateBrandKit({ ...kit, fonts: bad })).toBeNull();
  });

  it('writes fonts to a kit file and never the logo', () => {
    const saved = saveBrandKit({ ...input(), logo, logoDark: dark, fonts }, memoryStorage(), 10);
    if (saved.status !== 'saved') throw new Error('save failed');
    const text = serializeBrandKitFile(saved.kit);
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(['fonts', 'lookName', 'lookText', 'name', 'schema', 'swatches']);
    for (const id of [logo.id, dark.id]) expect(text).not.toContain(id);
    expect(parseBrandKitFile(text)).toMatchObject({ fonts });
    expect(parseBrandKitFile(text.replace('"fonts"', '"logo": {},\n  "fonts"'))).toBeNull();
  });

  it('says there is no room when the browser is out of space', () => {
    const storage = memoryStorage();
    storage.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
    expect(saveBrandKit(input(), storage)).toEqual({ status: 'full' });
  });
});
