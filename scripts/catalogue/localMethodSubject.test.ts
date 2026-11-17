import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { digestGeneralImageMethodDefinition, parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { deriveClassicalSubject } from '@/lib/automation/generalImage/methodLocalSubject';
import { localMethodFixture } from '@/test/localMethodFixture';
import type { Sam31Request, Sam31Response } from '@/lib/segmentation/sam31Protocol';
import { prepareCatalogueMethod } from './localMethod';
import { runMethodFiles } from './methodRun';

const W = 400, H = 320, CX = 200, CY = 160, R = 75;
const inDisc = (x: number, y: number, cx = CX, cy = CY, r = R) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
/** A product disc on a shelf of differently coloured boxes: the classical routes refuse this scene. */
function busyScene(): { width: number; height: number; rgba: Uint8Array } {
  const rgba = new Uint8Array(W * H * 4);
  const palette = [[200, 60, 40], [40, 140, 200], [230, 200, 60], [60, 170, 90], [150, 80, 170], [240, 240, 235]];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const colour = inDisc(x, y) ? [20, 20, 25] : palette[(Math.floor(x / 37) + 3 * Math.floor(y / 29)) % palette.length]!;
    rgba.set([...colour, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, rgba };
}
function mask(on: (x: number, y: number) => boolean): string {
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (on(x, y)) out[y * W + x] = 255;
  return Buffer.from(out).toString('base64');
}
const disc = mask((x, y) => inDisc(x, y));
/** A local SAM stand-in answering the subject noun with `subject` and the people/animal nouns with `excluded`. */
function segmenter(answers: { text?: { alpha: string; score: number }[]; box?: { alpha: string; score: number }[]; person?: string[] }) {
  const calls: Sam31Request[] = [];
  const port = { segment: vi.fn(async (request: Sam31Request): Promise<Sam31Response> => {
    calls.push(request);
    const masks = request.mode === 'interactive' ? answers.box ?? []
      : request.text === 'person' ? (answers.person ?? []).map(alpha => ({ alpha, score: 0.9 }))
      : request.text === 'animal' ? [] : answers.text ?? [];
    return { masks: masks.map(entry => ({ alpha8Base64: entry.alpha, score: entry.score, scoreKind: request.mode === 'text' ? 'detector-confidence' : 'predicted-iou' })) } as unknown as Sam31Response;
  }) };
  return { port, calls };
}
async function promptedMethod(noun: string | null = 'jar') {
  const method = await localMethodFixture() as unknown as Record<string, unknown> & { artifact: Record<string, unknown> };
  method.artifact = { ...method.artifact, subjectPrompt: noun };
  return method;
}
const bytes = () => encodeRgba8Png({ width: W, height: H, data: busyScene().rgba });
const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

describe('method subject from the local segmenter', () => {
  it('the classical routes refuse the busy fixture', () => {
    expect(deriveClassicalSubject(busyScene()).evidence.reason).not.toBeNull();
  });
  it('admits a SAM matte that passes the independent checks and records its route', async () => {
    const { port, calls } = segmenter({ text: [{ alpha: disc, score: 0.9 }], box: [{ alpha: disc, score: 0.98 }] });
    const result = await prepareCatalogueMethod({ method: await promptedMethod(), bytes: bytes(), subject: { segmenter: port } });
    expect(result.status).toBe('checks-passed');
    expect(result.receipt).toMatchObject({ subject: { route: 'sam31-box' }, subjectAdmission: { route: 'sam31-box' } });
    expect(calls.map(c => c.mode === 'text' ? c.text : 'box')).toEqual(['jar', 'person', 'animal', 'box']);
  });
  it('keeps a SAM matte touching the frame as needs-check', async () => {
    const touching = mask((x, y) => inDisc(x, y) || (y > 150 && y < 170 && x < CX));
    const { port } = segmenter({ text: [{ alpha: touching, score: 0.9 }], box: [{ alpha: touching, score: 0.98 }] });
    const result = await prepareCatalogueMethod({ method: await promptedMethod(), bytes: bytes(), subject: { segmenter: port } });
    expect(result.status).toBe('needs-check');
    expect(result.receipt.failures.join()).toContain('cropped-at-source-frame');
  });
  it('keeps a split SAM matte as needs-check', async () => {
    const split = mask((x, y) => inDisc(x, y, 120, 160, 50) || inDisc(x, y, 290, 160, 50));
    const { port } = segmenter({ text: [{ alpha: split, score: 0.9 }], box: [{ alpha: split, score: 0.98 }] });
    const result = await prepareCatalogueMethod({ method: await promptedMethod(), bytes: bytes(), subject: { segmenter: port } });
    expect(result.status).toBe('needs-check');
    expect(result.receipt.failures.join()).toContain('split-subject');
  });
  it('refuses a matte whose contour misses the photograph’s edges, a person, rival products and an unsure model', async () => {
    const shifted = mask((x, y) => inDisc(x - 12, y));
    const cases: [Parameters<typeof segmenter>[0], string][] = [
      [{ text: [{ alpha: shifted, score: 0.9 }], box: [{ alpha: shifted, score: 0.98 }] }, 'edge-disagreement'],
      [{ text: [{ alpha: disc, score: 0.9 }], box: [{ alpha: disc, score: 0.98 }], person: [disc] }, 'person-or-animal'],
      [{ text: [{ alpha: disc, score: 0.9 }, { alpha: mask((x, y) => inDisc(x, y, 340, 60, 50)), score: 0.85 }] }, 'more-than-one-product'],
      [{ text: [{ alpha: disc, score: 0.5 }], box: [{ alpha: disc, score: 0.9 }] }, 'model-unsure'],
      [{ text: [] }, 'subject-prompt-not-found'],
    ];
    for (const [answers, reason] of cases) {
      const result = await prepareCatalogueMethod({ method: await promptedMethod(), bytes: bytes(), subject: { segmenter: segmenter(answers).port } });
      expect(result.status, reason).toBe('needs-check');
      expect(result.receipt.failures.join(), reason).toContain(reason);
    }
  });
  it('never asks the segmenter without a subject noun', async () => {
    const { port } = segmenter({ text: [{ alpha: disc, score: 0.9 }] });
    const result = await prepareCatalogueMethod({ method: await promptedMethod(null), bytes: bytes(), subject: { segmenter: port } });
    expect(result.status).toBe('needs-check');
    expect(port.segment).not.toHaveBeenCalled();
  });
});

describe('subject noun in the stored method', () => {
  it('accepts a product noun, drops null without changing the digest, and refuses people and animals', async () => {
    const plain = parseStoredGeneralImageMethodDefinition(await localMethodFixture());
    const nulled = parseStoredGeneralImageMethodDefinition(await promptedMethod(null));
    expect(plain && nulled && await digestGeneralImageMethodDefinition(nulled)).toBe(plain && await digestGeneralImageMethodDefinition(plain));
    expect(parseStoredGeneralImageMethodDefinition(await promptedMethod('glass bottle'))).toMatchObject({ artifact: { subjectPrompt: 'glass bottle' } });
    for (const noun of ['dog', 'woman', 'Cat', 'bottle; rm', ' jar']) expect(parseStoredGeneralImageMethodDefinition(await promptedMethod(noun)), noun).toBeNull();
  });
});

describe('agent-supplied mattes on the method CLI', () => {
  async function run(matte: Uint8Array) {
    const root = await mkdtemp(join(tmpdir(), 'method-mattes-')); roots.push(root);
    const input = join(root, 'in'), mattes = join(root, 'mattes'); await mkdir(input); await mkdir(mattes);
    const source = bytes(); await writeFile(join(input, 'shelf.png'), source);
    const rgba = new Uint8Array(W * H * 4); for (let i = 0; i < W * H; i++) rgba.set([matte[i]!, matte[i]!, matte[i]!, 255], i * 4);
    await writeFile(join(mattes, createHash('sha256').update(source).digest('hex') + '.png'), encodeRgba8Png({ width: W, height: H, data: rgba }));
    const receipt = await runMethodFiles({ method: await promptedMethod(null), input, out: join(root, 'out'), mattes });
    expect(await readFile(join(input, 'shelf.png'))).toEqual(Buffer.from(source));
    return receipt;
  }
  it('admits a digest-bound matte that passes the checks and refuses one that touches the frame', async () => {
    const good = await run(Buffer.from(disc, 'base64'));
    expect(good).toMatchObject({ written: 1, rows: [{ execution: { subject: { route: 'supplied-matte' } } }] });
    const cropped = await run(Buffer.from(mask((x, y) => inDisc(x, y) || x < 30), 'base64'));
    expect(cropped).toMatchObject({ written: 0, rows: [{ status: 'needs-check', failures: [expect.stringContaining('supplied-matte')] }] });
  });
});
