import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CAPS, json, parseRow, sha256 } from './contract';
import { load, parseJsonBytes, parseSavedPlan } from './io';

const feature = { label: 'Upper detail', verified: true, anchor: { x: 450, y: 450 },
  region: { left: 350, top: 350, right: 550, bottom: 550 } };
const row = { id: 'A', photo: 'photo.png', sha256: 'a'.repeat(64), title: 'Test object', approved: true,
  features: [feature, { ...feature, label: 'Lower detail', anchor: { x: 1100, y: 1100 },
    region: { left: 1000, top: 1000, right: 1200, bottom: 1200 } }] };
const fields = ['id', 'photo', 'sha256', 'title', 'approved', 'feature1', 'feature2'];
const csv = (rows: string[][]) => rows.map(cells => cells.map(cell => `"${cell.replaceAll('"', '""')}"`).join(',')).join('\r\n') + '\r\n';

describe('unambiguous authored transport', () => {
  let root: string, manifest: string, authored: string;
  beforeAll(async () => {
    root = await mkdtemp(join(await realpath(tmpdir()), 'feature-input-'));
    await mkdir(join(root, 'photos')); await writeFile(join(root, 'font.ttf'), 'bound font bytes');
    manifest = join(root, 'job.json');
    authored = JSON.stringify({ version: 1, photoRoot: 'photos', font: { path: 'font.ttf',
      sha256: sha256(await readFile(join(root, 'font.ttf'))), licensed: true, license: 'test fixture' },
    designer: { name: 'Synthetic fixture', attestation: 'literal-visible-features-only', approved: true },
    typography: 'editorial-v1', rows: [row] });
  });
  afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }); });

  it.each([
    ['designer approval', '"approved":true', '"approved":false,"approved":true'],
    ['escaped designer approval', '"approved":true', String.raw`"approved":false,"\u0061pproved":true`],
    ['feature verification', '"verified":true', '"verified":false,"verified":true'],
    ['escaped feature verification', '"verified":true', String.raw`"verified":false,"verifi\u0065d":true`],
    ['reverse approval', '"approved":true', '"approved":true,"approved":false'],
    ['repeated agreement', '"approved":true', '"approved":true,"approved":true'],
    ['font license', '"licensed":true', String.raw`"licensed":false,"licens\u0065d":true`],
    ['row approval', '"features":', String.raw`"\u0061pproved":false,"features":`],
    ['geometry', '"x":450', String.raw`"x":0,"\u0078":450`],
    ['top-level rows', '"rows":', String.raw`"r\u006fws":[],"rows":`],
  ])('rejects real raw duplicate keys: %s', async (_name, from, to) => {
    await writeFile(manifest, authored.replace(from, to));
    await expect(load(manifest)).rejects.toThrow('duplicate-json-key');
  });

  it('preserves authored strings, unique Unicode spelling and the full 100-row contract', async () => {
    const value = JSON.parse(authored);
    value.rows = Array.from({ length: CAPS.rows }, (_, i) => ({ ...row, id: `A${i}`, heroFrame: {
      sourceSha256: row.sha256, approved: true, bounds: { left: 0, top: 0, right: 1600, bottom: 1600 } } }));
    await writeFile(manifest, JSON.stringify(value).replaceAll('"approved":', String.raw`"\u0061pproved":`));
    expect((await load(manifest)).job.rows).toEqual(value.rows);
    expect(parseJsonBytes(Buffer.from(String.raw`{"text":"\"approved\":false,\"approved\":true"}`)))
      .toEqual({ text: '"approved":false,"approved":true' });
  });

  async function csvJob(header = fields, approved = 'true', first = JSON.stringify(feature), second = JSON.stringify(row.features[1])) {
    const bytes = Buffer.from(csv([header, [row.id, row.photo, row.sha256, row.title, approved, first, second]]));
    await writeFile(join(root, 'rows.csv'), bytes);
    const value = JSON.parse(authored); delete value.rows;
    await writeFile(manifest, json({ ...value, rowsCsv: 'rows.csv', rowsCsvSha256: sha256(bytes) }));
  }
  it.each(['"verified":false,"verified":true', String.raw`"verified":false,"\u0076erified":true`])('rejects raw contradictory JSON in either CSV feature cell: %s', async duplicate => {
      for (const position of [0, 1]) {
        const cells = row.features.map(f => JSON.stringify(f));
        cells[position] = cells[position]!.replace('"verified":true', duplicate);
        await csvJob(fields, 'true', cells[0], cells[1]);
        await expect(load(manifest)).rejects.toThrow('duplicate-json-key');
      }
    });
  it.each([
    ['id,photo', ...fields.slice(2)],
    [...fields.slice(0, 5), 'feature1,feature2'],
    [...fields, ''],
    ['photo', 'id', ...fields.slice(2)],
    [...fields.slice(0, 6), 'feature1'],
  ])('checks actual header fields and count: %j', async (...header) => {
    await csvJob(header); await expect(load(manifest)).rejects.toThrow('exact CSV headers required');
  });
  it.each(['', 'TRUE', 'False', ' true', 'false ', '1', '0', 'yes', 'null'])('refuses coercion of CSV approval: %j', async approved => {
    await csvJob(fields, approved); await expect(load(manifest)).rejects.toThrow('CSV approved must be exactly true or false');
  });
  it('keeps valid CSV and explicit row/feature false holds', async () => {
    await csvJob(); expect((await load(manifest)).job.rows).toEqual([row]);
    await csvJob(fields, 'false'); const held = (await load(manifest)).job.rows[0];
    expect(held).toEqual({ ...row, approved: false });
    expect(() => parseRow(held, 1600, 1600)).toThrow('title and features need designer approval');
    await csvJob(fields, 'true', JSON.stringify({ ...feature, verified: false }));
    const heldFeature = { value: (await load(manifest)).job.rows[0] };
    expect(() => parseRow(heldFeature.value, 1600, 1600)).toThrow('feature needs designer verification');
  });
  it('retains byte, UTF-8, token and depth refusal before input IO', async () => {
    for (const [bytes, message] of [
      [Buffer.alloc(CAPS.json + 1, 32), /limit|large|cap/],
      [Buffer.from([123, 34, 120, 34, 58, 34, 255, 34, 125]), /encoded data/],
      [Buffer.from('['.repeat(9) + '0' + ']'.repeat(9)), /depth/],
      [Buffer.from('[' + '0,'.repeat(16000) + '0]'), /token/],
    ] as const) {
      await writeFile(manifest, bytes); await expect(load(manifest)).rejects.toThrow(message);
    }
  });
});

describe('saved plan canonical bytes', () => {
  it.each([
    String.raw`{"partial":false,"partial":true}`,
    String.raw`{"partial":false,"p\u0061rtial":true}`,
    String.raw`{"manifest":"/a","manif\u0065st":"/b"}`,
    String.raw`{"outcomes":[{"verified":false,"verified":true}]}`,
  ])('refuses ambiguity before using any saved field: %s', raw => {
    expect(() => parseSavedPlan(Buffer.from(raw))).toThrow('noncanonical saved plan');
  });
  it('retains generated plan depth and size beyond authored-input parser limits', () => {
    let nested: unknown = { approved: true };
    for (let i = 0; i < 13; i++) nested = { nested };
    const plan = { outcomes: Array.from({ length: 200 }, () => ({ nested, values: Array(100).fill(0) })) };
    expect(parseSavedPlan(Buffer.from(json(plan)))).toEqual(plan);
  });
});
