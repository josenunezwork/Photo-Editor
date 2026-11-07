import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const modulePath = './installation.mjs';
const { canonicalPackageMetadata } = await import(modulePath) as { canonicalPackageMetadata(bytes: Buffer): Buffer };
const command = 'node scripts/campaignEditions/run.mjs';
const encode = (value: unknown): Buffer => Buffer.from(JSON.stringify(value));
const canonical = (value: unknown): string => canonicalPackageMetadata(encode(value)).toString();

describe('fixed campaign package metadata', () => {
  it('drops only unrelated script entries from the actual integrated package', async () => {
    const original = JSON.parse(await readFile('package.json', 'utf8')) as { scripts: Record<string, string> };
    const expected = canonical(original), changed = structuredClone(original);
    for (const key of ['studio:camera', 'campaign:locations', 'retail:tickets', 'retail:reprints']) delete changed.scripts[key];
    expect(canonical(changed)).toBe(expected);
    changed.scripts['next:command'] = 'node next.mjs';
    changed.scripts['preunrelated:command'] = 'node unrelated-side-effect.mjs';
    expect(canonical(changed)).toBe(expected);
    changed.scripts['next:command'] = 'echo changed';
    expect(canonical(changed)).toBe(expected);
    delete changed.scripts['next:command'];
    expect(canonical(changed)).toBe(expected);
  });
  it.each(['type', 'imports', 'exports', 'name', 'dependencies', 'engines', 'config', 'unknownFutureField'])('retains non-script field %s', key => {
    const original = { scripts: { 'campaign:editions': command }, [key]: { a: 'original' } };
    expect(canonical({ ...original, [key]: { a: 'changed' } })).not.toBe(canonical(original));
  });
  it('canonicalizes spacing, retaining object order, nested data and exact numeric lexemes', () => {
    const original = { type: 'module', scripts: { 'campaign:editions': command }, x: [1, true, null, { z: 2, a: 'text' }] };
    expect(canonicalPackageMetadata(Buffer.from(JSON.stringify(original, null, 2))).toString())
      .toBe(canonical(original));
    expect(canonical({ ...original, x: [1, true, null, { a: 'text', z: 2 }] })).not.toBe(canonical(original));
    const raw = `{"scripts":{"campaign:editions":${JSON.stringify(command)}},"x":9007199254740992}`;
    expect(canonicalPackageMetadata(Buffer.from(raw)).toString()).not.toBe(canonicalPackageMetadata(Buffer.from(raw.replace('0992', '0993'))).toString());
  });
  it.each(['imports', 'exports'])('preserves resolution condition order in %s', key => {
    const original = { scripts: { 'campaign:editions': command }, [key]: { node: './first.mjs', default: './second.mjs' } };
    expect(canonical({ ...original, [key]: { default: './second.mjs', node: './first.mjs' } })).not.toBe(canonical(original));
  });
  it.each(['precampaign:editions', 'campaign:editions', 'postcampaign:editions'])('refuses changed dispatch or side effects in %s', key => {
    expect(() => canonical({ scripts: { 'campaign:editions': command, [key]: 'echo effect' } })).toThrow('producer-dispatch-refused');
  });
  it('binds even empty lifecycle entries and refuses missing or malformed dispatch', () => {
    const original = { scripts: { 'campaign:editions': command } };
    for (const key of ['precampaign:editions', 'postcampaign:editions']) {
      expect(canonical({ scripts: { ...original.scripts, [key]: '' } })).not.toBe(canonical(original));
    }
    for (const value of [{}, { scripts: {} }, { scripts: [] }, { scripts: { ...original.scripts, unrelated: 1 } }]) {
      expect(() => canonical(value)).toThrow();
    }
  });
  it.each([
    '"scripts":{},"scripts":{}', '"x":{"a":1,"a":2}', '"x":{"a":1,"\\u0061":2}',
    '"__proto__":{}', '"x":{"constructor":{}}', '"x":[{"prototype":{}}]',
    '"x":01', '"x":[1,]', '"x":{"a":1,}', '"x":NaN',
  ])('refuses ambiguous or hostile JSON: %s', tail => {
    const raw = `{"scripts":{"campaign:editions":${JSON.stringify(command)}},${tail}}`;
    expect(() => canonicalPackageMetadata(Buffer.from(raw))).toThrow('producer-json-refused');
  });
  it('bounds full metadata, nesting and UTF-8 decoding', () => {
    expect(() => canonicalPackageMetadata(Buffer.alloc(4 * 1024 ** 2 + 1))).toThrow('producer-json-cap');
    expect(() => canonicalPackageMetadata(Buffer.from('['.repeat(66) + '0' + ']'.repeat(66)))).toThrow('producer-json-refused');
    expect(() => canonicalPackageMetadata(Buffer.from([0xff]))).toThrow();
  });
});
