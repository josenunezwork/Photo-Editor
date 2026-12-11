import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import { isRecord } from '@/lib/guards';
import {
  describeLayerProgramReplyRejection,
  generalImageLayerProgramReplyAllowed,
  generalImageLayerProgramSchema,
  parseGeneralImageLayerProgramReply,
  type GeneralImageLayerProgramContext,
  type LayerProgramWireScene,
} from './layerProgramContract';
import * as runner from './layerProgramRunner';
import type { LayerProgram, PartAtlas, PartAtlasPartMeta, Raster, ReframeSpec } from './layerProgramTypes';
import { runSource } from './sources';

// ag-mirrorplan: the plan and repair schemas offer `mirror` and `keepReadable` on a frame reframe, so a request such as
// "mirror it, but the corner logo must stay readable" (agency R11) can be planned instead of refused.

type Schema = Record<string, unknown>;
const W = 64, H = 48;
// Synthetic 64x48 scene: a product on the left and a logo in the top-right corner, clear of it.
const PRODUCT_BOX = { left: 1250, top: 2500, right: 4375, bottom: 7500 };
const LOGO_BOX = { left: 7500, top: 0, right: 9375, bottom: 2500 };
const scene: LayerProgramWireScene = {
  native: { width: W, height: H },
  working: { width: W, height: H },
  backdrop: 'plain',
  subject: { x: 8, y: 12, width: 20, height: 24 },
  tilt: 0,
  corners: ['top-right'],
  logoReference: false,
  toneReference: false,
  upscale: false,
  markRemoval: true,
  parts: [
    { pick: 1, id: 'product', kind: 'product', label: 'Locker', box: PRODUCT_BOX, reliable: true },
    { pick: 2, id: 'corner-logo', kind: 'logo', label: 'Corner logo', box: LOGO_BOX, reliable: true },
  ],
};
const plan: GeneralImageLayerProgramContext = { mode: 'plan', scene, refusedRungs: [] };
const MIRROR_FRAME_ONLY_REJECTION = 'mirror only goes on a frame reframe; crop, straighten, perspective and upscale cannot be mirrored';

function resolve(schema: unknown, defs: Schema): unknown {
  return isRecord(schema) && typeof schema.$ref === 'string' ? resolve(defs[schema.$ref.replace('#/$defs/', '')], defs) : schema;
}

/** The reframe variants of the plan proposal, by kind. */
function reframeVariants(schema: Schema): Schema[] {
  const defs = isRecord(schema.$defs) ? schema.$defs : {};
  const proposal = (schema.properties as Schema).proposal as Schema;
  const planProposal = (proposal.anyOf as Schema[]).find(branch =>
    ((branch.properties as Schema).kind as Schema).enum?.toString() === 'layer-program-plan')!;
  const reframe = resolve((planProposal.properties as Schema).reframe, defs) as Schema;
  return (reframe.anyOf as unknown[]).map(variant => resolve(variant, defs)).filter(isRecord);
}
const kindOf = (variant: Schema): string | undefined =>
  isRecord(variant.properties) && isRecord(variant.properties.kind) ? (variant.properties.kind.enum as string[])[0] : undefined;

const R11_FRAME = {
  kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: 0, padding: 'transparent',
  mirror: 'horizontal', keepReadable: ['corner-logo'],
} as const;
function planReply(reframe: unknown, strict = false): Schema {
  return {
    kind: 'layer-program-plan',
    intent: [{ id: 'i1', say: 'Mirror the photo so the latch faces the other way; keep the corner logo readable.', layerId: 'reframe' }],
    queries: [], pre: [], reframe, post: [], summary: 'Mirrored the photo and kept the corner logo readable.',
    ...(strict ? { declined: null } : {}),
  };
}
/** Strict structured output spells every absent optional key as null. */
const strictFrame = (frame: Schema): Schema => ({ subject: null, expand: null, mirror: null, keepReadable: null, ...frame });

/** Removes the two keys this lane adds, giving main's frame variants back. */
function withoutMirrorKeys(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(withoutMirrorKeys);
  if (!isRecord(schema)) return schema;
  const out: Schema = {};
  for (const [key, value] of Object.entries(schema)) out[key] = withoutMirrorKeys(value);
  if (isRecord(out.properties) && kindOf(out) === 'frame') {
    const { mirror: _mirror, keepReadable: _keep, ...rest } = out.properties;
    out.properties = rest;
    if (Array.isArray(out.required)) out.required = out.required.filter(name => name !== 'mirror' && name !== 'keepReadable');
  }
  return out;
}

describe('mirror on the planner schema (ag-mirrorplan)', () => {
  for (const compact of [true, false]) {
    const label = compact ? 'compact' : 'strict';
    const schema = generalImageLayerProgramSchema(plan, true, compact);

    it(`${label}: both frame variants offer mirror (horizontal|vertical) and keepReadable, with a description each`, () => {
      const frames = reframeVariants(schema).filter(variant => kindOf(variant) === 'frame');
      expect(frames.length).toBe(2);
      for (const frame of frames) {
        const props = frame.properties as Schema;
        const mirror = props.mirror as Schema, keep = props.keepReadable as Schema;
        expect(JSON.stringify(mirror)).toContain('"enum":["horizontal","vertical"]');
        // Strict wraps an optional key as anyOf [null, key]; the description sits on the key either way.
        expect(JSON.stringify(mirror)).toMatch(/"description":"Flips the whole photo/);
        expect(JSON.stringify(keep)).toMatch(/"description":"Text, logo, label or mark part ids/);
        expect(JSON.stringify(keep)).toContain('"maxItems":8');
        // Optional on the compact wire; required and nullable on the strict one.
        expect((frame.required as string[]).includes('mirror')).toBe(!compact);
      }
      for (const variant of reframeVariants(schema).filter(variant => kindOf(variant) !== undefined && kindOf(variant) !== 'frame')) {
        expect(Object.keys(variant.properties as Schema)).not.toContain('mirror');
        expect(Object.keys(variant.properties as Schema)).not.toContain('keepReadable');
      }
    });

    it(`${label}: the scripted R11 reply validates, is admitted, and reaches the runner's mirror path on a 64x48 photo`, async () => {
      const reply = planReply(compact ? R11_FRAME : strictFrame(R11_FRAME), !compact);
      const validate = new Ajv().compile(schema);
      expect(validate({ proposal: reply }), JSON.stringify(validate.errors)).toBe(true);
      let reason: string | undefined;
      expect(generalImageLayerProgramReplyAllowed(reply as { kind: string }, plan, true, why => { reason ??= why; }), reason).toBe(true);
      const parsed = parseGeneralImageLayerProgramReply(reply);
      expect(parsed?.kind).toBe('layer-program-plan');
      const reframe = (parsed as { reframe: ReframeSpec }).reframe;
      expect(reframe).toMatchObject({ kind: 'frame', mirror: 'horizontal', keepReadable: ['corner-logo'] });

      const before = runner.layerFrameMirrorCount();
      const execution = await runner.executeLayerProgram({
        program: programOf(reframe), atlas: atlasOf(), cache: runner.createLayerRenderCache(), target: 'preview',
        workingSource: photo(), resolveMatte: (() => null) as unknown as Parameters<typeof runner.executeLayerProgram>[0]['resolveMatte'], runSource,
      });
      expect(execution.aborted).toBe(false);
      expect(runner.layerFrameMirrorCount()).toBe(before + 1);
      console.log(`[mirrorplan] ${label} R11 reply reached the runner mirror path: count ${before} -> ${runner.layerFrameMirrorCount()}`);
      expect(execution.reframeFrame?.mirror?.axis).toBe('horizontal');
    });

    it(`${label}: mirror on crop, straighten, perspective or upscale is still refused with the frame-only reason`, () => {
      const others: Schema[] = [
        { kind: 'crop', box: { left: 0, top: 0, right: 10_000, bottom: 10_000 }, width: 0, height: 0, margin: 0, padding: 'auto' },
        { kind: 'straighten', width: 0, height: 0, rotationDegrees: 2 },
        { kind: 'perspective', width: 0, height: 0 },
        { kind: 'upscale', scale: 2, width: 0, height: 0 },
      ];
      const validate = new Ajv().compile(schema);
      for (const reframe of others) {
        for (const extra of [{ mirror: 'horizontal' }, { keepReadable: ['corner-logo'] }]) {
          const reply = planReply({ ...reframe, ...extra }, !compact);
          expect(validate({ proposal: reply })).toBe(false);
          expect(parseGeneralImageLayerProgramReply(reply)).toBeNull();
          expect(describeLayerProgramReplyRejection(reply)).toBe(MIRROR_FRAME_ONLY_REJECTION);
        }
      }
    });

    it(`${label}: replies without the keys validate and parse exactly as against main's schema`, () => {
      const ajv = new Ajv();
      const next = ajv.compile(schema);
      const main = ajv.compile(withoutMirrorKeys(schema) as Schema);
      expect(JSON.stringify(withoutMirrorKeys(schema))).not.toContain('keepReadable');
      const { mirror: _m, keepReadable: _k, ...plainFrame } = R11_FRAME;
      // Main's strict wire spells only subject and expand as null; the new one also mirror and keepReadable.
      const mainShape = (frame: Schema): Schema => (compact ? frame : { subject: null, expand: null, ...frame });
      const nextShape = (frame: Schema): Schema => (compact ? frame : strictFrame(frame));
      const frames: Schema[] = [
        plainFrame,
        { ...plainFrame, padding: [255, 255, 255], square: true },
        { ...plainFrame, marginPixels: null, expand: { left: 4, top: 0, right: 0, bottom: 0 } },
      ];
      const pairs: [Schema, Schema][] = [
        ...frames.map(frame => [planReply(mainShape(frame), !compact), planReply(nextShape(frame), !compact)] as [Schema, Schema]),
        ...[
          planReply({ kind: 'crop', box: { left: 0, top: 0, right: 5000, bottom: 5000 }, width: 0, height: 0, margin: 0, padding: 'auto', ...(compact ? {} : { native: null }) }, !compact),
          planReply(null, !compact),
          { kind: 'layer-program-cannot-meet', layerId: null, reason: 'Cannot.', deliverBestDraft: false, summary: 'Cannot.' },
        ].map(reply => [reply, reply] as [Schema, Schema]),
      ];
      for (const [mainReply, nextReply] of pairs) {
        expect(main({ proposal: mainReply }), JSON.stringify(main.errors)).toBe(true);
        expect(next({ proposal: nextReply }), JSON.stringify(next.errors)).toBe(true);
        expect(parseGeneralImageLayerProgramReply(nextReply)).toEqual(parseGeneralImageLayerProgramReply(mainReply));
        if (compact) expect(next({ proposal: mainReply })).toBe(main({ proposal: mainReply }));
      }
      const plainParsed = parseGeneralImageLayerProgramReply(planReply(plainFrame));
      expect(JSON.stringify((plainParsed as { reframe: unknown }).reframe)).not.toContain('mirror');
    });
  }
});

function programOf(reframe: ReframeSpec): LayerProgram {
  return { programId: 'mirrorplan', sourceSha256: 'a'.repeat(64), steerEpoch: 0, intent: [], queries: [], attempts: [], pre: [], reframe, post: [] };
}
function photo(): Raster {
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i += 1) data.set([(i % W) * 3, Math.floor(i / W) * 4, 100, 255], i * 4);
  return { width: W, height: H, data };
}
function atlasOf(): PartAtlas {
  const parts: PartAtlasPartMeta[] = scene.parts.map(part => ({
    id: part.id, kind: part.kind, label: part.label, box: part.box, coverage: 0.05, dominantRgb: [0, 0, 0], reliable: true,
  }));
  return {
    workingSize: { width: W, height: H }, nativeSize: { width: W, height: H },
    getMask: () => null, isReliable: () => true, listPicks: () => [], listParts: () => parts.map(part => part.id),
    listPartMeta: () => parts, getPartMeta: ref => parts.find(part => 'part' in ref && part.id === ref.part) ?? null,
  };
}
