import { mkdir, mkdtemp, readFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { decodeSource } from '../graphicsPack/decode';
import { JPEG_WASM_ENCODER_NAME } from '../marketplaceBatch/jpegWasmEncoder';
import { encodeFinal, sizeOutputs } from './stages';
import { parseSpec } from './spec';
import { manifestCsv, type ImageRow } from './report';

it('uses the shipped JPEG encoder at explicit quality and preserves dimensions', async () => {
  const input = resolve('scripts/catalogue/fixtures/inputs/SKU-005__01.png');
  const spec = parseSpec(JSON.parse(await readFile('scripts/catalogue/fixtures/shop-presentation.json', 'utf8')));
  const output = await encodeFinal(input, { ...spec, format: 'jpeg', quality: 82 });
  const source = await decodeSource(await readFile(input)), decoded = await decodeSource(output.bytes);
  expect(output.encoder).toEqual({ name: JPEG_WASM_ENCODER_NAME, quality: 82, subsampling: '4:4:4' });
  expect([decoded.width, decoded.height]).toEqual([source.width, source.height]);
  expect(output.bytes[0]).toBe(255); expect(output.bytes[1]).toBe(216);
});

it('escapes formula-leading scraped fields for spreadsheet review without changing JSON facts', () => {
  const row = { listingId: '=1+1', imageId: 'im-safe', imageOrder: 1, sourceImage: '@image', originalFilename: '+name', url: '-url', status: 'error', outputs: [] } as unknown as ImageRow;
  const csv = manifestCsv([row]);
  expect(csv).toContain('"\'=1+1"'); expect(csv).toContain('"\'@image"');
  expect(row.listingId).toBe('=1+1');
});

it('retains a held size and continues through the shipped pack for a later eligible size', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'catalogue-sizes-'))), source = resolve('scripts/catalogue/fixtures/inputs/SKU-005__01.png');
  await mkdir(join(directory, 'graphics-prepare-conflict'));
  const spec = parseSpec(JSON.parse(await readFile('scripts/catalogue/fixtures/shop-presentation.json', 'utf8')));
  const outputs = await sizeOutputs(source, { directory, source, markFile: null, spec: { ...spec, sizes: [
    { name: 'tooBig', width: 1600, height: 1600 }, { name: 'conflict', width: 80, height: 80 }, { name: 'small', width: 80, height: 80 },
  ] } });
  expect(outputs[0]!.source).toBe('');
  expect(outputs[0]!.evidence).toMatchObject({ status: 'withheld', reason: 'upscale-required' });
  expect(outputs[1]!.source).toBe('');
  expect(outputs[1]!.evidence).toMatchObject({ reason: 'output-exists-or-case-collides' });
  expect(outputs[2]!.source).toBeTruthy();
  expect(await decodeSource(await readFile(outputs[2]!.source))).toMatchObject({ width: 80, height: 80 });
});
