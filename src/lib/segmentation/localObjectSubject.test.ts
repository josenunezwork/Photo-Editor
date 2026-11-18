import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { runLocalMethod, type LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { assessLocalObjectMatte, deriveClassicalSubject, LOCAL_OBJECT_ROUTE, localObjectModelMayAnswer, methodRequiresSubject } from '@/lib/automation/generalImage/methodLocalSubject';
import { localMethodFixture } from '@/test/localMethodFixture';
import { readLocalObjectMatte, type LocalObjectModelPorts } from './localObjectSubject';
import { SALIENT_OBJECT_MODEL, preprocessForSalientObject, salientObjectProbability } from './salientObjectModel';

async function resolveLocalObjectSubject(
  source: Parameters<typeof readLocalObjectMatte>[0],
  classical: ReturnType<typeof deriveClassicalSubject>,
  ports: LocalObjectModelPorts,
  signal?: AbortSignal,
) {
  if (!localObjectModelMayAnswer(classical)) return null;
  const { working: { width, height, data } } = classical;
  return assessLocalObjectMatte(source, classical, await readLocalObjectMatte(source, { width, height, rgba: data }, ports, signal));
}

const W = 400, H = 320;
type Raster = { width: number; height: number; rgba: Uint8Array };
const inProduct = (x: number, y: number, cx = 200, cy = 160) => (x - cx) ** 2 / 90 ** 2 + (y - cy) ** 2 / 110 ** 2 <= 1;
/** A near-black product on dark checked cloth: the classical routes find it but cannot separate it cleanly. */
function darkOnDarkCloth(): Raster {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const cloth = ((x >> 3) + (y >> 3)) % 2 ? 50 : 30;
    rgba.set(inProduct(x, y) ? [12, 12, 14, 255] : [cloth, cloth - 4, cloth + 6, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, rgba };
}
/** A noisy dark frame the classical routes judge busy. */
function busyFrame(): Raster {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const n = rnd() * 30; rgba.set(inProduct(x, y) ? [18, 16, 20, 255] : [30 + n, 28 + n, 32 + n, 255], (y * W + x) * 4); }
  return { width: W, height: H, rgba };
}
/** The model's answer on its stretched 1024 grid, drawn from a source-space predicate. */
function probability(on: (x: number, y: number) => boolean, level = 255) {
  const size = SALIENT_OBJECT_MODEL.size, alpha = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (on((x + 0.5) * W / size, (y + 0.5) * H / size)) alpha[y * size + x] = level;
  return { width: size, height: size, alpha };
}
function ports(overrides: Partial<LocalObjectModelPorts> = {}): LocalObjectModelPorts {
  return { segmentObject: vi.fn(async () => probability(inProduct)), segmentPeople: vi.fn(async () => null), ...overrides };
}
async function methodSource(raster: Raster): Promise<LocalMethodSource> {
  return { ...raster, identity: 'photo', revision: '1', decoder: 'test', orientation: 1, profile: 'srgb', originalByteDigest: await sha256Bytes(raster.rgba) };
}

describe('the on-device object model as method subject evidence', () => {
  it('admits a dark-on-dark product the classical routes refuse, and the method then passes', async () => {
    const raster = darkOnDarkCloth(), method = await localMethodFixture(), source = await methodSource(raster);
    const classical = deriveClassicalSubject(raster);
    expect(classical.evidence.reason).toBe('not-separated');
    expect((await runLocalMethod(method, source)).status).toBe('needs-check');

    const outcome = await resolveLocalObjectSubject(raster, classical, ports());
    expect(outcome).toMatchObject({ status: 'admitted', attempt: { route: LOCAL_OBJECT_ROUTE, reason: null } });
    if (outcome?.status !== 'admitted') throw new Error('unreachable');
    expect(outcome.alpha).toHaveLength(W * H);
    expect(outcome.confidence).toBeGreaterThanOrEqual(0.95);
    const result = await runLocalMethod(method, { ...source, evidence: { width: W, height: H, pixelDigest: await sha256Bytes(raster.rgba), alpha: outcome.alpha, confidence: outcome.confidence, route: outcome.attempt.route } });
    expect(result.status).toBe('checks-passed');
    expect(result.receipt).toMatchObject({ subject: { route: LOCAL_OBJECT_ROUTE } });
  });

  it('refuses a matte that is mostly a person', async () => {
    const raster = darkOnDarkCloth();
    const person = vi.fn(async (working: Raster) => Uint8Array.from({ length: working.width * working.height }, (_, i) => inProduct((i % working.width) * W / working.width, Math.floor(i / working.width) * H / working.height) ? 255 : 0));
    const outcome = await resolveLocalObjectSubject(raster, deriveClassicalSubject(raster), ports({ segmentPeople: person }));
    expect(outcome).toMatchObject({ status: 'refused', reason: 'person-or-animal' });
    expect(person).toHaveBeenCalledOnce();
  });

  it('never consults the model for a scene the classical routes judged busy', async () => {
    const raster = busyFrame(), classical = deriveClassicalSubject(raster), model = ports();
    expect(classical.busy).toBe(true);
    expect(await resolveLocalObjectSubject(raster, classical, model)).toBeNull();
    expect(model.segmentObject).not.toHaveBeenCalled();
  });

  it('refuses two products, an unsure answer and a model that cannot run', async () => {
    const raster = darkOnDarkCloth(), classical = deriveClassicalSubject(raster);
    const two = (x: number, y: number) => (x - 110) ** 2 + (y - 160) ** 2 <= 50 ** 2 || (x - 290) ** 2 + (y - 160) ** 2 <= 50 ** 2;
    expect(await resolveLocalObjectSubject(raster, classical, ports({ segmentObject: async () => probability(two) }))).toMatchObject({ status: 'refused', reason: 'split-subject' });
    // Probability near one half everywhere inside the product: the model could not decide.
    expect(await resolveLocalObjectSubject(raster, classical, ports({ segmentObject: async () => probability(inProduct, 140) }))).toMatchObject({ status: 'refused', reason: 'model-unsure' });
    expect(await resolveLocalObjectSubject(raster, classical, ports({ segmentObject: async () => { throw new Error('download failed'); } }))).toMatchObject({ status: 'refused', reason: 'local-object-model-unavailable' });
  });

  it('applies to a method only when the runner itself needs a subject', async () => {
    const method = await localMethodFixture();
    expect(methodRequiresSubject(method.artifact)).toBe(true);
    expect(methodRequiresSubject({ ...method.artifact, helpers: [], checks: method.artifact.checks.filter(check => check.scope === 'output') })).toBe(false);
  });

  it('stops before the person model when the object inference is cancelled', async () => {
    const raster = darkOnDarkCloth(), controller = new AbortController();
    const model = ports({ segmentObject: async () => { controller.abort(); return probability(inProduct); } });
    await expect(resolveLocalObjectSubject(raster, deriveClassicalSubject(raster), model, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(model.segmentPeople).not.toHaveBeenCalled();
  });
});

describe('the pinned model file', () => {
  it('is a revision-pinned Apache-2.0 file with a fixed identity', () => {
    expect(SALIENT_OBJECT_MODEL).toMatchObject({ licence: 'Apache-2.0', size: 1024, byteLength: 176_223_448 });
    expect(SALIENT_OBJECT_MODEL.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.isFrozen(SALIENT_OBJECT_MODEL)).toBe(true);
  });

  it('stretches the frame to the model grid and centres values on zero', () => {
    const width = 3, height = 2, rgba = new Uint8Array(width * height * 4).fill(255);
    const input = preprocessForSalientObject(rgba, width, height);
    expect(input).toHaveLength(3 * 1024 * 1024);
    expect(input[0]).toBeCloseTo(0.5, 6);
    expect(input[3 * 1024 * 1024 - 1]).toBeCloseTo(0.5, 6);
    expect(() => preprocessForSalientObject(rgba, 4, 2)).toThrow();
  });

  it('reads the export\'s doubled sigmoid back to a probability and refuses anything else', () => {
    const plane = new Float32Array(1024 * 1024).fill(0.5);
    plane[1] = 1 / (1 + Math.exp(-1));
    plane[2] = 1 / (1 + Math.exp(-0.5));
    const decoded = salientObjectProbability(plane);
    expect([decoded.alpha[0], decoded.alpha[1], decoded.alpha[2]]).toEqual([0, 255, 128]);
    plane[3] = 0.2;
    expect(() => salientObjectProbability(plane)).toThrow('unexpected output');
    expect(() => salientObjectProbability(new Float32Array(10))).toThrow('unexpected output');
  });
});
