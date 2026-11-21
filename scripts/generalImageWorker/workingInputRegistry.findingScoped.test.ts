import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { deriveGeneralImageFindingScopedMask, GENERAL_IMAGE_FINDING_SCOPE_LIMITS as LIMITS } from '@/lib/automation/generalImage/findingScopedFootprint';
import { createGeneralImagePreview, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageRepairActivation, GeneralImageRepairReviewReceipt, GeneralImageRepairServiceInput } from '@/lib/automation/generalImage/repairInputTypes';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageInspectionRect, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImagePixels, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { createRoutingPolicy } from './providerRouting';
import { verifyWorkingImagePreservation } from './workingImagePreservation';
import { WorkingInputRegistry } from './workingInputRegistry';

const policy = createRoutingPolicy('gpt-6.1-terra', 'gpt-6.1-sol');
const service = { provider: 'openai', model: 'test-image', executionRevision: 'openai-image-png-v2', maxCostMicrosPerCall: 1000 };
const signal = new AbortController().signal;
type Footprint = GeneralImageRepairServiceInput['footprint'];

const image = (width: number, height: number, pixel: (x: number, y: number) => readonly number[]): GeneralImagePixels => {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) rgba.set(pixel(x, y), (y * width + x) * 4);
  return encodeGeneralImagePixels(width, height, rgba)!;
};
const alphaOnly = (width: number, height: number, inside: (x: number, y: number) => number) => image(width, height, (x, y) => [0, 0, 0, inside(x, y)]);
const bytes = (pixels: GeneralImagePixels) => decodeGeneralImagePixels(pixels)!;
const digest = async (pixels: GeneralImagePixels) => sha256Bytes(bytes(pixels));
/** Paints `paint` into every pixel the mask admits; alpha always stays the original's. */
const paste = (parent: GeneralImagePixels, mask: GeneralImagePixels, original: GeneralImagePixels, paint: (x: number, y: number) => readonly number[]) => {
  const p = bytes(parent), m = bytes(mask), o = bytes(original);
  return image(parent.width, parent.height, (x, y) => { const i = (y * parent.width + x) * 4; return m[i + 3]! > 0 ? [...paint(x, y).slice(0, 3), o[i + 3]!] : [p[i]!, p[i + 1]!, p[i + 2]!, p[i + 3]!]; });
};
const inPadded = (x: number, y: number, boxes: readonly GeneralImageInspectionRect[]) => boxes.some(box => x >= box.x - LIMITS.boxPadPx && x < box.x + box.width + LIMITS.boxPadPx && y >= box.y - LIMITS.boxPadPx && y < box.y + box.height + LIMITS.boxPadPx);

interface Frame { width: number; height: number; source: GeneralImageAsset; mask: GeneralImageAsset | null; footprint: GeneralImagePixels | null; parent: GeneralImagePixels }
function frame(width = 48, height = 32, options: { maskless?: boolean; taskPermissionParent?: boolean; permission?: (x: number, y: number) => number; base?: (x: number, y: number) => boolean } = {}): Frame {
  const source: GeneralImageAsset = { ...image(width, height, (x, y) => [(x * 5) % 256, (y * 7) % 256, (x + y) % 256, x === 0 && y === 0 ? 1 : 255]), id: 'source', name: 'Source', role: 'source' };
  const permission = options.permission ?? ((x: number) => x < width - 4 ? 255 : 0);
  const mask: GeneralImageAsset | null = options.maskless ? null : { ...alphaOnly(width, height, permission), id: 'mask', name: 'Mask', role: 'mask' };
  const p = mask ? bytes(mask) : null;
  const inBase = options.base ?? ((x: number, y: number) => x >= 8 && x < 24 && y >= 6 && y < 26);
  const footprint = options.taskPermissionParent ? mask : alphaOnly(width, height, (x, y) => inBase(x, y) ? (p ? p[(y * width + x) * 4 + 3]! : 255) : 0);
  const parent = paste(source, footprint ?? alphaOnly(width, height, () => 255), source, (x, y) => [200, (x * 3) % 256, (y * 11) % 256]);
  return { width, height, source, mask, footprint, parent };
}

async function registryFor(f: Frame) {
  const task = 'task';
  const registry = new WorkingInputRegistry({ taskId: task, source: f.source, mask: f.mask, imageService: service, policy, expiresAt: Date.now() + 600000, isCurrent: epoch => epoch === 0 });
  const planner: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: task, intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1000000, planAllowed: false, goal: 'Clean the subject edge', assets: [f.source, ...(f.mask ? [f.mask] : [])].map(({ rgbaBase64: _pixels, ...info }) => info), journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingInspections: 4, observations: [], userDirections: [], remainingExperiments: 8, imageServicesAllowed: true, imageService: service, maxImageCostMicros: 10000, requirements: [{ id: 'r1', text: 'Clean the edge', status: 'open' }, { id: 'r2', text: 'Preserve the rest', status: 'open' }], step: 1 };
  await registry.useContext(planner);
  const parent = (await registry.registerOutput({ kind: 'python', pixels: f.parent, input: f.source, effectiveMask: f.footprint }, signal))!;
  expect(parent).not.toBeNull();
  const scope = (proof: GeneralImageWorkingOutputProof) => ({ taskId: task, intentEpoch: 0, width: f.width, height: f.height, sourceSha256: proof.sourceSha256, protectionMaskSha256: proof.protectionMaskSha256, serviceContextDigest: proof.serviceContextDigest!, goal: planner.goal, userDirections: planner.userDirections, requirements: planner.requirements.map(({ id, text }) => ({ id, text })) });
  const result: GeneralImageModelTurnResult = { proposal: { kind: 'critique', verdict: 'revise', summary: 'The rim remains', issues: ['Pale rim by the leg'], metRequirementIds: ['r2'], unmetRequirementIds: ['r1'] }, receipt: { taskId: task, intentEpoch: 0, policyId: policy.policyId, route: 'critic', model: policy.critic.model, reservedMicros: policy.critic.maxCostMicrosPerCall, usage: { inputTokens: 100, outputTokens: 10, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 30 } } };
  let revision = 0;
  async function revise(proof: GeneralImageWorkingOutputProof, pixels: GeneralImagePixels, local = false): Promise<GeneralImageRepairActivation> {
    const chainedLocal = registry.outputLineage(proof)?.purpose === 'reviewed-local-integration';
    const routing = chainedLocal ? { route: 'expert-critic', reason: 'generative-review' } as const : { route: 'critic', reason: 'critic' } as const;
    const { width, height, rgbaBase64 } = f.source;
    const request: GeneralImageModelRequest = { ...planner, role: 'critic', routing, requirements: planner.requirements.map(({ id, text }) => ({ id, text })), previews: [await createGeneralImagePreview(f.source, 'source', 'source'), await createGeneralImagePreview(pixels, 'candidate', 'candidate')], workingReview: { outputId: proof.outputId, scopeDigest: proof.scopeDigest, candidate: pixels }, ...(chainedLocal ? { continuationReview: { version: 'general-image-continuation-review-v1' as const, parentOutputId: 'source', parent: { width, height, rgbaBase64 } } } : {}) };
    const pending = (await registry.prepareReview(request, signal))!;
    expect(pending).not.toBeNull();
    const review: GeneralImageRepairReviewReceipt = registry.settleReviewOutcome(pending.token, { ...result, receipt: { ...result.receipt, route: routing.route, model: policy[routing.route].model, reservedMicros: policy[routing.route].maxCostMicrosPerCall } }, signal).workingRepairReview!;
    expect(review).not.toBeNull();
    revision += 1;
    const body = { version: GENERAL_IMAGE_PROTOCOL, ...scope(proof), outputId: review.outputId, reviseReviewId: review.reviseReviewId, reviewSequence: review.reviewSequence, selectionRevision: revision, scopeDigest: review.scopeDigest, effectiveMaskSha256: review.effectiveMaskSha256 };
    const activation = (local ? await registry.activateLocalRepair({ ...body, purpose: 'reviewed-local-integration' }, signal) as unknown as GeneralImageRepairActivation : await registry.activateRepair({ ...body, purpose: 'reviewed-repair' }, signal))!;
    expect(activation).not.toBeNull();
    return activation;
  }
  const request = (activation: GeneralImageRepairActivation, pixels: GeneralImagePixels, footprint: Footprint): GeneralImageServiceRequest => ({ version: GENERAL_IMAGE_PROTOCOL, taskId: task, intentEpoch: 0, prompt: 'Remove the rim', source: f.source, mask: f.mask, maxCostMicros: 1000, imageService: service, repairInput: { purpose: 'reviewed-repair', activationId: activation.activationId, selectionRevision: activation.selectionRevision, scopeDigest: activation.scopeDigest, pixels, footprint } });
  return { registry, parent, revise, request };
}
const scoped = (boxes: GeneralImageInspectionRect[], base: Footprint = { kind: 'task-permission' }, outwardPx = 6): Footprint => ({ kind: 'finding-scoped', base: base as Extract<Footprint, { kind: 'task-permission' | 'retained-mask' }>, boxes, outwardPx });

describe('finding-scoped REPAIR through the working-input registry', () => {
  it('admits a finding-scoped repair whose recomputed mask stays inside permission and binds the child to it', async () => {
    const f = frame(48, 32, { permission: (x, y) => x < 44 ? (y % 3 ? 255 : 128) : 0 });
    const r = await registryFor(f); const activation = await r.revise(r.parent, f.parent);
    const box = { x: 25, y: 12, width: 4, height: 4 };
    const consumed = (await r.registry.consumeRepair(r.request(activation, f.parent, scoped([box], { kind: 'retained-mask', pixels: f.footprint! })), signal))!;
    expect(consumed).not.toBeNull();
    const derived = deriveGeneralImageFindingScopedMask({ base: f.footprint, permission: f.mask, citedBoxes: [box], outwardPx: 6, width: 48, height: 32 })!;
    expect(consumed.effectiveMask).toEqual({ width: derived.width, height: derived.height, rgbaBase64: derived.rgbaBase64 });
    const m = bytes(consumed.effectiveMask!), p = bytes(f.mask!);
    for (let i = 3; i < m.length; i += 4) expect(m[i]!).toBeLessThanOrEqual(p[i]!);
    expect([m[(13 * 48 + 26) * 4 + 3], m[(12 * 48 + 26) * 4 + 3]]).toEqual([255, 128]); // the box, just outside the parent's footprint, is now editable at permission alpha
    const child = paste(f.parent, consumed.effectiveMask!, f.source, () => [10, 20, 30]);
    const output = (await r.registry.registerOutput({ kind: 'image-service', pixels: child, input: consumed.pixels, inputToken: consumed.token, effectiveMask: consumed.effectiveMask }, signal))!;
    expect(output).not.toBeNull();
    expect(output.effectiveMaskSha256).toBe(await digest(derived));
    expect(r.registry.outputLineage(output)).toMatchObject({ purpose: 'reviewed-repair', parentOutputId: r.parent.outputId, effectiveMaskSha256: await digest(derived) });
  });

  it('property: 200 random masks, permissions and boxes admit only support inside padded boxes and permission, and preserve the parent outside them', async () => {
    let seed = 11; const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    let admitted = 0;
    for (let trial = 0; trial < 200; trial += 1) {
      const W = 24 + Math.floor(random() * 24), H = 16 + Math.floor(random() * 24);
      const cx = W * random(), cy = H * random(), radius = 3 + random() * 10, hole = random() * W;
      const f = frame(W, H, { maskless: random() < 0.2, taskPermissionParent: random() < 0.25, permission: (x, y) => Math.abs(x - hole) < 2 ? 0 : (x * 31 + y * 17) % 5 === 0 ? 90 : 255, base: (x, y) => Math.hypot(x - cx, y - cy) < radius });
      if (!f.footprint && !f.mask && trial % 2) continue;
      const boxes = Array.from({ length: 1 + Math.floor(random() * 4) }, () => { const width = 1 + Math.floor(random() * 6), height = 1 + Math.floor(random() * 6); return { x: Math.floor(random() * (W - width)), y: Math.floor(random() * (H - height)), width, height }; });
      const base: Footprint = f.footprint === f.mask ? { kind: 'task-permission' } : { kind: 'retained-mask', pixels: f.footprint! };
      const outwardPx = 4 + Math.floor(random() * 17);
      const derived = deriveGeneralImageFindingScopedMask({ base: base.kind === 'retained-mask' ? f.footprint : null, permission: f.mask, citedBoxes: boxes, outwardPx, width: W, height: H });
      const r = await registryFor(f); const activation = await r.revise(r.parent, f.parent);
      const consumed = await r.registry.consumeRepair(r.request(activation, f.parent, scoped(boxes, base, outwardPx)), signal);
      if (!derived) { expect(consumed).toBeNull(); continue; }
      admitted += 1;
      expect(consumed!.effectiveMask).toEqual({ width: W, height: H, rgbaBase64: derived.rgbaBase64 });
      const mask = bytes(derived), permission = f.mask ? bytes(f.mask) : null;
      for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
        const a = mask[(y * W + x) * 4 + 3]!;
        if (a) { expect(inPadded(x, y, boxes)).toBe(true); expect(a).toBe(permission ? permission[(y * W + x) * 4 + 3]! : 255); }
      }
      const child = paste(f.parent, derived, f.source, (x, y) => [(x * 13) % 256, 255 - y, 77]);
      expect(verifyWorkingImagePreservation(f.source, f.parent, child, f.mask, derived)).toBe(true);
      const c = bytes(child), parent = bytes(f.parent), source = bytes(f.source);
      for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
        const i = (y * W + x) * 4;
        expect(c[i + 3]).toBe(source[i + 3]);
        if (!inPadded(x, y, boxes)) expect([c[i], c[i + 1], c[i + 2]]).toEqual([parent[i], parent[i + 1], parent[i + 2]]);
      }
      const output = await r.registry.registerOutput({ kind: 'image-service', pixels: child, input: consumed!.pixels, inputToken: consumed!.token, effectiveMask: consumed!.effectiveMask }, signal);
      expect(output?.effectiveMaskSha256).toBe(await digest(derived));
      // One byte changed outside the derived mask is refused.
      const outside = Array.from({ length: W * H }, (_, index) => index).find(index => mask[index * 4 + 3] === 0 && (!permission || permission[index * 4 + 3]! > 0));
      if (outside !== undefined) { const tampered = bytes(child); tampered[outside * 4] = (tampered[outside * 4]! + 1) % 256; expect(verifyWorkingImagePreservation(f.source, f.parent, encodeGeneralImagePixels(W, H, tampered)!, f.mask, derived)).toBe(false); }
    }
    expect(admitted).toBeGreaterThan(100);
  }, 60_000);

  it('chains finding-scoped repairs from the first base, not the narrowed mask', async () => {
    const f = frame(64, 40, { base: (x, y) => x >= 8 && x < 40 && y >= 4 && y < 36 });
    const r = await registryFor(f); const first = await r.revise(r.parent, f.parent);
    const near = { x: 10, y: 6, width: 4, height: 4 };
    const consumed = (await r.registry.consumeRepair(r.request(first, f.parent, scoped([near], { kind: 'retained-mask', pixels: f.footprint! })), signal))!;
    const childPixels = paste(f.parent, consumed.effectiveMask!, f.source, () => [1, 2, 3]);
    const child = (await r.registry.registerOutput({ kind: 'image-service', pixels: childPixels, input: consumed.pixels, inputToken: consumed.token, effectiveMask: consumed.effectiveMask }, signal))!;
    // A later finding inside the original base but far outside the narrowed mask.
    const far = { x: 34, y: 28, width: 4, height: 4 };
    const narrowed = bytes(consumed.effectiveMask!); expect(narrowed[(29 * 64 + 35) * 4 + 3]).toBe(0);
    const second = await r.revise(child, childPixels);
    expect(await r.registry.consumeRepair(r.request(second, childPixels, scoped([far], { kind: 'retained-mask', pixels: consumed.effectiveMask! })), signal)).toBeNull();
    const third = await r.revise(child, childPixels);
    const chained = (await r.registry.consumeRepair(r.request(third, childPixels, scoped([far], { kind: 'retained-mask', pixels: f.footprint! })), signal))!;
    expect(chained).not.toBeNull();
    expect(bytes(chained.effectiveMask!)[(29 * 64 + 35) * 4 + 3]).toBe(255);
    const grandPixels = paste(childPixels, chained.effectiveMask!, f.source, () => [4, 5, 6]);
    const grand = (await r.registry.registerOutput({ kind: 'image-service', pixels: grandPixels, input: chained.pixels, inputToken: chained.token, effectiveMask: chained.effectiveMask }, signal))!;
    // A plain retained-mask repair of a scoped output stays on its own narrowed mask, and keeps the base for later.
    const fourth = await r.revise(grand, grandPixels);
    expect(await r.registry.consumeRepair(r.request(fourth, grandPixels, { kind: 'retained-mask', pixels: f.footprint! }), signal)).toBeNull();
    const fifth = await r.revise(grand, grandPixels);
    const plain = (await r.registry.consumeRepair(r.request(fifth, grandPixels, { kind: 'retained-mask', pixels: chained.effectiveMask! }), signal))!;
    expect(plain).not.toBeNull();
    const greatPixels = paste(grandPixels, plain.effectiveMask!, f.source, () => [7, 8, 9]);
    const great = (await r.registry.registerOutput({ kind: 'image-service', pixels: greatPixels, input: plain.pixels, inputToken: plain.token, effectiveMask: plain.effectiveMask }, signal))!;
    const sixth = await r.revise(great, greatPixels);
    expect(await r.registry.consumeRepair(r.request(sixth, greatPixels, scoped([near], { kind: 'retained-mask', pixels: f.footprint! })), signal)).not.toBeNull();
  });

  it('chains a task-permission base and admits it only where the parent truly used task permission', async () => {
    const f = frame(48, 32, { taskPermissionParent: true });
    const r = await registryFor(f); const first = await r.revise(r.parent, f.parent);
    const consumed = (await r.registry.consumeRepair(r.request(first, f.parent, scoped([{ x: 30, y: 20, width: 3, height: 3 }])), signal))!;
    expect(consumed).not.toBeNull();
    const childPixels = paste(f.parent, consumed.effectiveMask!, f.source, () => [9, 9, 9]);
    const child = (await r.registry.registerOutput({ kind: 'image-service', pixels: childPixels, input: consumed.pixels, inputToken: consumed.token, effectiveMask: consumed.effectiveMask }, signal))!;
    const second = await r.revise(child, childPixels);
    expect(await r.registry.consumeRepair(r.request(second, childPixels, scoped([{ x: 4, y: 4, width: 3, height: 3 }])), signal)).not.toBeNull();
    const g = frame(48, 32); const s = await registryFor(g); const activation = await s.revise(s.parent, g.parent);
    expect(await s.registry.consumeRepair(s.request(activation, g.parent, scoped([{ x: 10, y: 10, width: 3, height: 3 }])), signal)).toBeNull();
  });

  it('refuses tampered bases, permission escape, a client-substituted narrowed mask, out-of-mask edits and finding-scoped local repair', async () => {
    const f = frame(48, 32); const box = { x: 25, y: 12, width: 4, height: 4 };
    const tamperedBase = bytes(f.footprint!); tamperedBase[(20 * 48 + 30) * 4 + 3] = 255;
    const escape = bytes(f.footprint!); escape[(10 * 48 + 46) * 4 + 3] = 255;
    for (const base of [encodeGeneralImagePixels(48, 32, tamperedBase)!, encodeGeneralImagePixels(48, 32, escape)!, f.mask!]) {
      const r = await registryFor(f); const activation = await r.revise(r.parent, f.parent);
      expect(await r.registry.consumeRepair(r.request(activation, f.parent, scoped([box], { kind: 'retained-mask', pixels: base })), signal)).toBeNull();
    }
    const r = await registryFor(f);
    const derived = deriveGeneralImageFindingScopedMask({ base: f.footprint, permission: f.mask, citedBoxes: [box], outwardPx: 6, width: 48, height: 32 })!;
    const activation = await r.revise(r.parent, f.parent);
    expect(await r.registry.consumeRepair(r.request(activation, f.parent, { kind: 'retained-mask', pixels: derived }), signal)).toBeNull();
    const again = await r.revise(r.parent, f.parent);
    const consumed = (await r.registry.consumeRepair(r.request(again, f.parent, scoped([box], { kind: 'retained-mask', pixels: f.footprint! })), signal))!;
    const child = paste(f.parent, f.footprint!, f.source, () => [50, 60, 70]);
    // Edits across the whole retained footprint fall outside the recomputed mask, under either mask claim.
    expect(await r.registry.registerOutput({ kind: 'image-service', pixels: child, input: consumed.pixels, inputToken: consumed.token, effectiveMask: consumed.effectiveMask }, signal)).toBeNull();
    expect(await r.registry.registerOutput({ kind: 'image-service', pixels: child, input: consumed.pixels, inputToken: consumed.token, effectiveMask: f.footprint }, signal)).toBeNull();
    const inside = paste(f.parent, consumed.effectiveMask!, f.source, () => [50, 60, 70]);
    expect(await r.registry.registerOutput({ kind: 'image-service', pixels: inside, input: consumed.pixels, inputToken: consumed.token, effectiveMask: consumed.effectiveMask }, signal)).toBeNull();
  });

  it('admits finding-scoped local REPAIR integration, preserves REPAIR outside finding_mask, and refuses tampered outputs', async () => {
    const f = frame(64, 40, { base: (x, y) => x >= 8 && x < 56 && y >= 4 && y < 36 }); const box = { x: 10, y: 10, width: 4, height: 4 };
    const local = await registryFor(f);
    const generated = paste(f.source, f.footprint!, f.source, () => [90, 90, 90]);
    const output = (await local.registry.registerOutput({ kind: 'image-service', pixels: generated, input: f.source, effectiveMask: f.footprint }, signal))!;
    const request = (activation: GeneralImageRepairActivation, footprint: Footprint) => ({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, program: 'print(1)', assets: [f.source, f.mask!], localRepairInput: { purpose: 'reviewed-local-integration' as const, activationId: activation.activationId, selectionRevision: activation.selectionRevision, scopeDigest: activation.scopeDigest, pixels: generated, footprint, parent: { kind: 'original' as const } } });
    const scopedActivation = await local.revise(output, generated, true);
    const consumed = (await local.registry.consumeLocalRepair(request(scopedActivation, scoped([box], { kind: 'retained-mask', pixels: f.footprint! })), signal))!;
    expect(consumed).not.toBeNull();
    expect(consumed.findingScoped).toBe(true);
    const derived = deriveGeneralImageFindingScopedMask({ base: f.footprint, permission: f.mask, citedBoxes: [box], outwardPx: 6, width: 64, height: 40 })!;
    expect(consumed.effectiveMask).toEqual({ width: 64, height: 40, rgbaBase64: derived.rgbaBase64 });
    // An edit that modifies pixels inside finding_mask while preserving REPAIR outside finding_mask registers cleanly.
    const refined = paste(generated, consumed.effectiveMask!, f.source, () => [120, 40, 200]);
    const registered = await local.registry.registerOutput({ kind: 'python', pixels: refined, input: consumed.pixels, inputToken: consumed.token, effectiveMask: consumed.effectiveMask, localRepairBaseline: consumed.proposal }, signal);
    expect(registered).not.toBeNull();
    expect(registered!.effectiveMaskSha256).toBe(await digest(derived));
    // Tampering with pixels outside finding_mask (e.g. x=45 inside wider footprint) is refused.
    const escapedActivation = await local.revise(output, generated, true);
    const escapedConsumed = (await local.registry.consumeLocalRepair(request(escapedActivation, scoped([box], { kind: 'retained-mask', pixels: f.footprint! })), signal))!;
    const wideEdit = paste(generated, f.footprint!, f.source, () => [250, 250, 250]);
    expect(await local.registry.registerOutput({ kind: 'python', pixels: wideEdit, input: escapedConsumed.pixels, inputToken: escapedConsumed.token, effectiveMask: escapedConsumed.effectiveMask, localRepairBaseline: escapedConsumed.proposal }, signal)).toBeNull();
    // Plain retained-mask local repair still works when full-mask scope is requested.
    const plain = await local.revise(output, generated, true);
    expect(await local.registry.consumeLocalRepair(request(plain, { kind: 'retained-mask', pixels: f.footprint! }), signal)).not.toBeNull();
  });

  it('binds chained local repair to the reviewed REPAIR bytes when the request falls back to the last registered mask', async () => {
    const f = frame(100, 80, { base: (x, y) => x >= 12 && x < 80 && y >= 20 && y < 70 });
    const local = await registryFor(f);
    const request = (activation: GeneralImageRepairActivation, pixels: GeneralImagePixels, footprint: Footprint) => ({
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task',
      intentEpoch: 0,
      program: 'def edit(images, context): return images["REPAIR"]',
      assets: [f.source, f.mask!],
      repairScope: 'finding-boxes' as const,
      localRepairInput: { purpose: 'reviewed-local-integration' as const, activationId: activation.activationId, selectionRevision: activation.selectionRevision, scopeDigest: activation.scopeDigest, pixels, footprint, parent: { kind: 'original' as const } },
    });
    const firstBox = { x: 11, y: 24, width: 2, height: 2 };
    const activate = await local.revise(local.parent, f.parent, true);
    const first = (await local.registry.consumeLocalRepair(request(activate, f.parent, scoped([firstBox], { kind: 'retained-mask', pixels: f.footprint! })), signal))!;
    expect(first).not.toBeNull();
    const narrowMask = first.effectiveMask!;
    const repaired = paste(f.parent, narrowMask, f.source, () => [90, 40, 10]);
    const child = (await local.registry.registerOutput({ kind: 'python', pixels: repaired, input: first.pixels, inputToken: first.token, effectiveMask: narrowMask, localRepairBaseline: first.proposal }, signal))!;
    expect(child).not.toBeNull();
    const next = await local.revise(child, repaired, true);
    const inherited = { kind: 'retained-mask' as const, pixels: narrowMask };
    expect(await local.registry.consumeLocalRepair(request(next, repaired, { kind: 'retained-mask', pixels: f.footprint! }), signal)).toBeNull();
    expect(await local.registry.consumeLocalRepair(request(next, f.parent, inherited), signal)).toBeNull();
    const continued = (await local.registry.consumeLocalRepair(request(next, repaired, inherited), signal))!;
    expect(continued).toMatchObject({ proposal: repaired, effectiveMask: narrowMask, preserveProposal: true, findingScoped: false });
    const final = paste(repaired, narrowMask, f.source, () => [99, 40, 10]);
    const registration = { kind: 'python' as const, input: continued.pixels, inputToken: continued.token, effectiveMask: narrowMask, localRepairBaseline: continued.proposal };
    const erased = paste(f.source, narrowMask, f.source, () => [99, 40, 10]);
    expect(await local.registry.registerOutput({ ...registration, pixels: erased }, signal)).toBeNull();
    const grandchild = (await local.registry.registerOutput({ ...registration, pixels: final }, signal))!;
    expect(local.registry.outputLineage(grandchild)).toMatchObject({ parentOutputId: null, integrationOutputId: child.outputId, effectiveMaskSha256: child.effectiveMaskSha256 });

    const later = await local.revise(grandchild, final, true);
    const farBox = { x: 64, y: 54, width: 3, height: 3 };
    const far = await local.registry.consumeLocalRepair(request(later, final, scoped([farBox], { kind: 'retained-mask', pixels: f.footprint! })), signal);
    expect(far).toMatchObject({ proposal: final, preserveProposal: true, findingScoped: true });
    const offset = (farBox.y * f.width + farBox.x) * 4 + 3;
    expect(bytes(narrowMask)[offset]).toBe(0);
    expect(bytes(far!.effectiveMask!)[offset]).toBe(255);
  });

  it('subtracts dilated person masks (default 4 px margin) from finding-scoped and retained-mask repairs while registering the post-subtraction digest', async () => {
    const W = 48, H = 32;
    const f = frame(W, H, { maskless: true, base: (x, y) => x >= 6 && x < 24 && y >= 6 && y < 26 });
    const person = new Uint8Array(W * H);
    for (let y = 10; y < 22; y += 1) for (let x = 26; x < 38; x += 1) person[y * W + x] = 255;

    const r = await registryFor(f);
    const activation = await r.revise(r.parent, f.parent);
    const seamBox = { x: 18, y: 10, width: 14, height: 12 };
    const consumed = (await r.registry.consumeRepair(
      r.request(activation, f.parent, scoped([seamBox], { kind: 'retained-mask', pixels: f.footprint! }, 10)),
      signal,
      { masks: [person] },
    ))!;
    expect(consumed).not.toBeNull();
    const m = bytes(consumed.effectiveMask!);
    // Nothing inside person (x=26..37, y=10..21) or within 4 px of it (x=22..41, y=6..25) may remain editable.
    for (let y = 6; y < 26; y += 1) {
      for (let x = 22; x < 42; x += 1) {
        expect(m[(y * W + x) * 4 + 3], `pixel (${x},${y}) within 4 px of person`).toBe(0);
      }
    }
    // Editable pixels clear of the 4 px person margin (e.g. x=18, y=14) remain active.
    expect(m[(14 * W + 18) * 4 + 3]).toBe(255);
    const child = paste(f.parent, consumed.effectiveMask!, f.source, () => [12, 34, 56]);
    const output = await r.registry.registerOutput({ kind: 'image-service', pixels: child, input: consumed.pixels, inputToken: consumed.token, effectiveMask: consumed.effectiveMask }, signal);
    expect(output).not.toBeNull();
    expect(output!.effectiveMaskSha256).toBe(await digest(consumed.effectiveMask!));
  });
});
