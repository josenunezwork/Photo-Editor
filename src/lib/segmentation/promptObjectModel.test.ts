import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROMPT_OBJECT_MODEL_BYTES } from './promptObjectModelChoice';
import {
  PROMPT_OBJECT_DOWNLOAD_BYTES,
  PROMPT_OBJECT_INPUT_SIZE,
  PROMPT_OBJECT_MODEL,
  preprocessForPromptObject,
} from './promptObjectModel';

describe('prompt object model pins', () => {
  it('pins three files to immutable revisions with exact length and hash', () => {
    const files = Object.values(PROMPT_OBJECT_MODEL.files);
    expect(files).toHaveLength(3);
    for (const file of files) {
      expect(file.url).toMatch(/^https:\/\/huggingface\.co\/litert-community\/SAM2\.1-Hiera-Tiny-(Image-Encoder|Mask-Decoder)\/resolve\/[0-9a-f]{40}\/[a-z0-9_]+\.(tflite|bin)$/);
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(Number.isSafeInteger(file.byteLength) && file.byteLength > 0).toBe(true);
    }
    expect(PROMPT_OBJECT_MODEL.files.promptConst.byteLength).toBe(768 * 4);
    expect(PROMPT_OBJECT_DOWNLOAD_BYTES).toBe(97_249_760);
    expect(PROMPT_OBJECT_MODEL_BYTES).toBe(PROMPT_OBJECT_DOWNLOAD_BYTES);
    expect(PROMPT_OBJECT_MODEL.licence).toBe('Apache-2.0');
    expect(Object.isFrozen(PROMPT_OBJECT_MODEL.files.encoder)).toBe(true);
  });

  it('is worker-safe: imports nothing', () => {
    const source = readFileSync(resolve(import.meta.dirname, 'promptObjectModel.ts'), 'utf8');
    expect(source).not.toMatch(/^\s*import\s/m);
  });
});

describe('preprocessForPromptObject', () => {
  it('stretches to 1024 square NCHW with ImageNet normalisation', () => {
    const width = 3, height = 2;
    const rgba = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) rgba.set([255, 0, 128, 255], i * 4);
    const out = preprocessForPromptObject(rgba, width, height);
    const plane = PROMPT_OBJECT_INPUT_SIZE ** 2;
    expect(out).toHaveLength(3 * plane);
    for (const i of [0, 777, plane - 1]) {
      expect(out[i]).toBeCloseTo((1 - 0.485) / 0.229, 5);
      expect(out[plane + i]).toBeCloseTo((0 - 0.456) / 0.224, 5);
      expect(out[2 * plane + i]).toBeCloseTo((128 / 255 - 0.406) / 0.225, 5);
    }
  });

  it('keeps left/right and top/bottom where they were', () => {
    const width = 2, height = 2;
    const rgba = new Uint8Array([255, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255]);
    const out = preprocessForPromptObject(rgba, width, height);
    const s = PROMPT_OBJECT_INPUT_SIZE;
    expect(out[0]).toBeGreaterThan(2);
    expect(out[s - 1]).toBeLessThan(-2);
    expect(out[(s - 1) * s]).toBeLessThan(-2);
  });

  it('refuses a malformed image', () => {
    expect(() => preprocessForPromptObject(new Uint8Array(4), 2, 2)).toThrow();
    expect(() => preprocessForPromptObject(new Uint8Array(0), 0, 0)).toThrow();
  });
});
