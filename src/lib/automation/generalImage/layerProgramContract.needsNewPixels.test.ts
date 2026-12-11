import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  generalImageLayerProgramReplyAllowed,
  generalImageLayerProgramSchema,
  layerProgramOffersNeedsNewPixels,
  parseGeneralImageLayerProgramReply,
  type GeneralImageLayerProgramContext,
  type LayerProgramWireScene,
} from './layerProgramContract';

const scene: LayerProgramWireScene = {
  native: { width: 1200, height: 900 },
  working: { width: 1200, height: 900 },
  backdrop: 'plain',
  subject: { x: 180, y: 120, width: 640, height: 680 },
  tilt: 0,
  corners: [],
  logoReference: false,
  upscale: false,
  markRemoval: true,
  localSkills: 'qualified',
  localSkillSegmentation: true,
  semanticSegmentation: true,
  inpaintDonorAvailable: true,
  inpaintLamaAvailable: true,
  generativeEditAvailable: true,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Mailbox', box: { left: 1500, top: 1333, right: 6833, bottom: 8889 }, reliable: true },
  ],
};
const withoutService: LayerProgramWireScene = (({ generativeEditAvailable: _omit, ...rest }) => rest)(scene);

/** Legacy reader withheld the Source although the image service is configured: the one offered context. */
const offered: GeneralImageLayerProgramContext = { mode: 'plan', scene, refusedRungs: ['source:generative'] };
const admittedPlan: GeneralImageLayerProgramContext = { mode: 'plan', scene, refusedRungs: [] };
const noServicePlan: GeneralImageLayerProgramContext = { mode: 'plan', scene: withoutService, refusedRungs: ['source:generative'] };
const program = { programId: 'p', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], intent: [{ id: 'i', say: 'Brighten.', layerId: 'l' }],
  pre: [{ id: 'l', kind: 'patch', where: { part: 'whole-photo' }, detail: 'none', source: { fill: [10, 10, 10] } }],
  reframe: null, post: [], attempts: [] } as const;
const diff = { mode: 'diff', scene, refusedRungs: ['source:generative'], currentProgram: program,
  steer: { direction: 'Make it brighter.', steerEpoch: 1 } } as unknown as GeneralImageLayerProgramContext;
const repair = { mode: 'repair', scene, refusedRungs: ['source:generative'], currentProgram: program,
  repair: { targetLayerId: 'l', doubt: { layerId: 'l', primitive: 'seam', note: 'Edge.' }, frozenLayerIds: [], replayLayerIds: [], triedRungs: [] } } as unknown as GeneralImageLayerProgramContext;

const reply = (needsNewPixels: unknown) => ({
  kind: 'layer-program-cannot-meet', layerId: null, reason: 'Adding a hat means generating a new object.',
  deliverBestDraft: false, summary: 'I cannot add the hat on device.', needsNewPixels,
});

const cannotMeetVariant = (schema: unknown) => JSON.stringify(schema).includes('"needsNewPixels"');

describe('needsNewPixels: the planner\'s structured judgement that a request needs generated pixels', () => {
  it('is offered only on a plan turn whose image service is configured but whose generative Source was withheld', () => {
    expect(layerProgramOffersNeedsNewPixels(offered)).toBe(true);
    for (const context of [admittedPlan, noServicePlan, diff, repair]) expect(layerProgramOffersNeedsNewPixels(context)).toBe(false);
  });

  it('leaves every other context\'s schema exactly as main\'s (no needsNewPixels anywhere)', () => {
    for (const context of [admittedPlan, noServicePlan, diff, repair]) {
      for (const services of [false, true]) {
        for (const compact of [false, true]) expect(cannotMeetVariant(generalImageLayerProgramSchema(context, services, compact))).toBe(false);
      }
    }
    for (const services of [false, true]) {
      for (const compact of [false, true]) expect(cannotMeetVariant(generalImageLayerProgramSchema(offered, services, compact))).toBe(true);
    }
  });

  it('the offered schema validates the flagged and the null forms, and rejects an empty reason', () => {
    const validate = new Ajv({ strict: false }).compile(generalImageLayerProgramSchema(offered, true, false));
    const wrap = (proposal: unknown) => ({ proposal });
    const accepts = (value: unknown) => validate(value) || validate(wrap(value));
    expect(accepts(reply({ reason: 'A Santa hat is a new object.' }))).toBe(true);
    expect(accepts(reply(null))).toBe(true);
    expect(accepts(reply({ reason: '' }))).toBe(false);
    expect(accepts(reply({ reason: 'x', extra: 1 }))).toBe(false);
  });

  it('parses null as absent and keeps a reason', () => {
    expect(parseGeneralImageLayerProgramReply(reply(null))).not.toHaveProperty('needsNewPixels');
    expect(parseGeneralImageLayerProgramReply({ ...reply(null), needsNewPixels: undefined })).not.toHaveProperty('needsNewPixels');
    expect(parseGeneralImageLayerProgramReply(reply({ reason: 'A new object.' }))).toMatchObject({ needsNewPixels: { reason: 'A new object.' } });
    expect(parseGeneralImageLayerProgramReply(reply({ reason: '' }))).toBeNull();
    expect(parseGeneralImageLayerProgramReply(reply({ reason: 'x', extra: 1 }))).toBeNull();
    expect(parseGeneralImageLayerProgramReply(reply('generate it'))).toBeNull();
  });

  it('refuses a flagged reply in any context that did not offer the field; main\'s cannot-meet stays allowed', () => {
    const flagged = parseGeneralImageLayerProgramReply(reply({ reason: 'A new object.' }))!;
    const plain = parseGeneralImageLayerProgramReply(reply(null))!;
    expect(generalImageLayerProgramReplyAllowed(flagged, offered, false)).toBe(true);
    expect(generalImageLayerProgramReplyAllowed(flagged, offered, true)).toBe(true);
    for (const context of [admittedPlan, noServicePlan, diff]) {
      expect(generalImageLayerProgramReplyAllowed(flagged, context, true)).toBe(false);
      expect(generalImageLayerProgramReplyAllowed(plain, context, true)).toBe(true);
    }
  });
});
