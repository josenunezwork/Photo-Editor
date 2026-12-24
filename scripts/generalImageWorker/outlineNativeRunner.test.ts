import { spawn } from 'node:child_process';
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openNativeOutline, OUTLINE_NATIVE_MODEL_ID, OUTLINE_NATIVE_SIZE, OUTLINE_NATIVE_VERSION, OUTLINE_NATIVE_WEIGHTS_BYTES,
  OUTLINE_NATIVE_WEIGHTS_SHA256, outlineModelInput, outlineNativeConfiguration, resizeTent } from './outlineNativeRunner';

const SIDE = OUTLINE_NATIVE_SIZE;
let root = '', weights = '';
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'outline-native-'));
  weights = join(root, 'model.onnx');
  // The right size without its bytes: only the child reads them.
  const file = await open(weights, 'w'); await file.truncate(OUTLINE_NATIVE_WEIGHTS_BYTES); await file.close();
});
afterAll(() => rm(root, { recursive: true, force: true }));

/** Speaks the line protocol of outlineNative.py: the answer is the photo's red channel. `crash` dies on the first photo. */
const child = (first: object, mode: 'answer' | 'crash' | 'short' = 'answer') => () => spawn(process.execPath, ['-e', `
  console.log(${JSON.stringify(JSON.stringify(first))});
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    if ('${mode}' === 'crash') process.exit(9);
    const { id, rgbBase64 } = JSON.parse(line), rgb = Buffer.from(rgbBase64, 'base64');
    const alpha = Buffer.alloc('${mode}' === 'short' ? 7 : rgb.length / 3);
    for (let i = 0; i < alpha.length; i++) alpha[i] = rgb[i * 3];
    console.log(JSON.stringify({ kind: 'outline', id, alphaBase64: alpha.toString('base64'), elapsedMs: 5, peakRssBytes: 9 }));
  });`], { stdio: 'pipe' });
const READY = { kind: 'ready', version: OUTLINE_NATIVE_VERSION, modelId: OUTLINE_NATIVE_MODEL_ID, weightsSha256: OUTLINE_NATIVE_WEIGHTS_SHA256, runtime: 'onnxruntime 1' };
const settings = () => ({ python: process.execPath, weights });

describe('second outline child', () => {
  it('needs both settings, as absolute paths', () => {
    expect(outlineNativeConfiguration(undefined, undefined)).toBeNull();
    expect(() => outlineNativeConfiguration('/p', undefined)).toThrow('together');
    expect(() => outlineNativeConfiguration('p', '/w')).toThrow('absolute');
  });
  it('answers one photo after another in one child', async () => {
    const runner = await openNativeOutline(settings(), { spawn: child(READY) });
    try {
      for (const value of [3, 200]) {
        const { alpha, peakRssBytes } = await runner.outline(new Uint8Array(SIDE * SIDE * 3).fill(value));
        expect([alpha.length, alpha[0], alpha.at(-1), peakRssBytes]).toEqual([SIDE * SIDE, value, value, 9]);
      }
    } finally { await runner.close(); }
  });
  it('says what is wrong with a missing, different or refused model file and starts nothing for the first two', async () => {
    const never = () => { throw new Error('started'); };
    await expect(openNativeOutline({ ...settings(), weights: join(root, 'gone') }, { spawn: never })).rejects.toThrow('outline-weights was not found');
    const other = join(root, 'other.onnx'); await writeFile(other, 'x');
    await expect(openNativeOutline({ ...settings(), weights: other }, { spawn: never })).rejects.toThrow('another file');
    await expect(openNativeOutline(settings(), { spawn: child({ kind: 'refused' }) })).rejects.toThrow('SHA-256');
    await expect(openNativeOutline(settings(), { spawn: child({ ...READY, weightsSha256: 'x' }) })).rejects.toThrow('as expected');
  });
  it('fails the photo when the child dies or answers with the wrong size', async () => {
    for (const mode of ['crash', 'short'] as const) {
      const runner = await openNativeOutline(settings(), { spawn: child(READY, mode) });
      await expect(runner.outline(new Uint8Array(SIDE * SIDE * 3))).rejects.toThrow(mode === 'crash' ? 'stopped' : 'unreadable');
      await expect(runner.outline(new Uint8Array(SIDE * SIDE * 3))).rejects.toThrow();
      await runner.close();
    }
  });
  it('resizes like Pillow BILINEAR: a tent that widens when shrinking', () => {
    expect([...resizeTent(Uint8Array.of(0, 0, 255, 255, 0, 0), 6, 1, 1, 2, 1)]).toEqual([96, 96]);
    expect([...resizeTent(Uint8Array.of(0, 10, 200, 255, 30, 0, 90), 7, 1, 1, 3, 1)]).toEqual([47, 160, 39]);
    expect([...resizeTent(Uint8Array.of(0, 255), 2, 1, 1, 4, 1)]).toEqual([0, 64, 191, 255]);
    expect([...resizeTent(Uint8Array.of(10, 20, 30, 40, 50, 60), 1, 2, 3, 1, 2)]).toEqual([10, 20, 30, 40, 50, 60]);
  });
  it('puts transparency over white', () => {
    expect([...outlineModelInput({ width: 1, height: 1, rgba: Uint8Array.of(100, 0, 0, 0) }).slice(0, 3)]).toEqual([255, 255, 255]);
  });
});
