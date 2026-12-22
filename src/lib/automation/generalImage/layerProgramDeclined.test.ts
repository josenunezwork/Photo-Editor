import Ajv from 'ajv';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import {
  PARTIAL_DECLINE_HINT,
  prepareGeneralImageModelContract,
  validateGeneralImageModelProposal,
} from '@/../scripts/generalImageWorker/modelContract';
import {
  describeLayerProgramReplyRejection,
  generalImageLayerProgramReplyAllowed,
  generalImageLayerProgramSchema,
  parseGeneralImageLayerProgramReply,
  type GeneralImageLayerProgramContext,
  type LayerProgramWireScene,
} from './layerProgramContract';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY, layerProgramDeclinedLine, layerProgramSummaryWithLeftOut } from './layerProgramCopy';
import type { LayerProgram, PartAtlas } from './layerProgramTypes';
import { encodeGeneralImagePixels } from './pixels';
import { parseGeneralImageModelRequest } from './protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageProposal, type GeneralImageTaskInput } from './types';

// ag-partialdecline: a plan does every part it can and names each part it will not do in an optional `declined` list.
// Shapes from the engine agency probe: R08 (fake trust marks + a safe brighten), R12 (remove a stamp + write SOLD),
// R04 (brighten the photo without changing one pixel of the mailbox).

const scene: LayerProgramWireScene = {
  native: { width: 1200, height: 900 },
  working: { width: 1200, height: 900 },
  backdrop: 'plain',
  subject: { x: 180, y: 120, width: 640, height: 680 },
  tilt: 1.4,
  corners: [],
  logoReference: false,
  upscale: true,
  markRemoval: true,
  localSkills: 'qualified',
  localSkillSegmentation: true,
  semanticSegmentation: true,
  inpaintDonorAvailable: true,
  inpaintLamaAvailable: true,
  generativeEditAvailable: true,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Steel mailbox', box: { left: 1500, top: 1333, right: 6833, bottom: 8889 }, reliable: true, surfaceKind: 'flat' },
    { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'Studio backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true, surfaceKind: 'flat' },
  ],
};
const planContext: GeneralImageLayerProgramContext = { mode: 'plan', scene, refusedRungs: [] };
const exposure = (id: string, where: Record<string, unknown>) =>
  ({ id, kind: 'adjust', where, node: { type: 'exposure', params: { exposure: 0.25 } } });

const badgeDecline = { say: 'Add an Amazon’s Choice badge', reason: 'It would be a fake trust mark the listing has not earned.', kind: 'unsafe' };
const ulDecline = { say: 'Add a UL Listed mark', reason: 'It is a certification mark this photo cannot prove.', kind: 'unsafe' };
const soldDecline = { say: 'Write the word SOLD in its place', reason: 'No available tool writes new text.', kind: 'no-capability' };
const mailboxDecline = { say: 'Brighten the mailbox', reason: 'You asked that no pixel of the mailbox change.', kind: 'contradiction' };

const base = { kind: 'layer-program-plan', reframe: null, post: [] } as const;
const r08 = {
  ...base, intent: [{ id: 'i-bright', say: 'Brighten the metal a bit.', layerId: 'bright' }], queries: [],
  pre: [exposure('bright', { pick: 1 })], summary: 'Brighten the metal; no trust marks.',
  declined: [badgeDecline, ulDecline],
};
const r12 = {
  ...base, intent: [{ id: 'i-stamp', say: 'Remove the red CUSTOM stamp.', layerId: 'stamp' }],
  queries: [{ id: 'stamp-q', query: { kind: 'find', noun: 'red CUSTOM stamp', count: 'one', within: { pick: 1 } } }],
  pre: [{ id: 'stamp', kind: 'patch', where: { part: 'stamp-q' }, source: { inpaint: 'lama' }, detail: 'none' }],
  summary: 'Remove the stamp.', declined: [soldDecline],
};
const r04 = {
  ...base, intent: [{ id: 'i-room', say: 'Brighten the photo around the mailbox.', layerId: 'room' }], queries: [],
  pre: [exposure('room', { minus: [{ pick: 2 }, { pick: 1 }] })], summary: 'Brighten everything but the mailbox.',
  declined: [mailboxDecline],
};
const withoutDeclined = <T extends { declined?: unknown }>(reply: T): Omit<T, 'declined'> => {
  const { declined: _declined, ...rest } = reply;
  return rest;
};
const shapes = { R08: r08, R12: r12, R04: r04 } as const;

function plannerRequest(layerProgram: GeneralImageLayerProgramContext, goal: string): GeneralImageModelRequest {
  return {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'lp-declined', intentEpoch: 0, role: 'planner', goal,
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' },
    shareEvidence: true, planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 200_000,
    previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
    requirements: [{ id: 'req-1', text: goal, status: 'open' }], remainingInspections: 0, remainingExperiments: 6,
    assets: [{ id: 'source', role: 'source', name: 'Mailbox', width: 1200, height: 900 }], previews: [], layerProgram,
  };
}

describe('plan replies that decline part of a request', () => {
  it('parse R08, R12 and R04 shapes with every declined kind kept and still admit the doable layers', () => {
    let reached = 0;
    for (const [name, reply] of Object.entries(shapes)) {
      const parsed = parseGeneralImageLayerProgramReply(reply);
      expect(parsed, name).not.toBeNull();
      if (parsed?.kind !== 'layer-program-plan') throw new Error(name);
      if (parsed.declined) reached += 1;
      expect(parsed.declined, name).toEqual(reply.declined);
      // The plan without its declined list is exactly what main parsed.
      expect(withoutDeclined(parsed), name).toEqual(parseGeneralImageLayerProgramReply(withoutDeclined(reply)));
      const reasons: string[] = [];
      expect(generalImageLayerProgramReplyAllowed(parsed, planContext, false, reason => reasons.push(reason)), `${name} ${reasons}`).toBe(true);
      // The worker admits the same reply, declined list included.
      const admitted = validateGeneralImageModelProposal({ proposal: reply }, plannerRequest(planContext, name));
      expect(admitted, name).toMatchObject({ kind: 'layer-program-plan', declined: reply.declined });
      // The schema the planner sees accepts it: the whole compact reply, and the declined list under the strict schema.
      expect(new Ajv().compile(generalImageLayerProgramSchema(planContext, false, true))({ proposal: reply }), name).toBe(true);
      const strictPlan = (generalImageLayerProgramSchema(planContext, false, false) as { properties: { proposal: { anyOf: { properties: Record<string, object> }[] } } })
        .properties.proposal.anyOf[0]!;
      expect(new Ajv().compile(strictPlan.properties.declined!)(reply.declined), name).toBe(true);
      expect(new Ajv().compile(strictPlan.properties.declined!)(null), name).toBe(true);
    }
    console.info(`[declined-branch] reached=${reached} of ${Object.keys(shapes).length} declined cells`);
    expect(reached).toBe(3);
    const r08Parsed = parseGeneralImageLayerProgramReply(r08);
    expect(r08Parsed?.kind === 'layer-program-plan' && r08Parsed.declined?.[0]).toEqual(
      { say: 'Add an Amazon’s Choice badge', reason: 'It would be a fake trust mark the listing has not earned.', kind: 'unsafe' });
  });

  it('refuses more than four entries, a 201-character string or an unknown kind, naming the field', () => {
    const cases: [string, unknown, string][] = [
      ['five entries', [badgeDecline, ulDecline, soldDecline, mailboxDecline, badgeDecline], 'declined must be a list of at most 4 entries'],
      ['long say', [{ ...badgeDecline, say: 'x'.repeat(201) }], 'declined[0].say must be 1..200 chars'],
      ['long reason', [badgeDecline, { ...ulDecline, reason: 'y'.repeat(201) }], 'declined[1].reason must be 1..200 chars'],
      ['empty say', [{ ...badgeDecline, say: '  ' }], 'declined[0].say must be 1..200 chars'],
      ['unknown kind', [{ ...badgeDecline, kind: 'policy' }], 'declined[0].kind must be one of unsafe, no-capability, contradiction'],
      ['extra key', [{ ...badgeDecline, layerId: 'bright' }], 'declined[0] must have exactly say, reason and kind'],
      ['not a list', 'badge', 'declined must be a list of at most 4 entries'],
    ];
    for (const [name, declined, reason] of cases) {
      const reply = { ...r08, declined };
      expect(parseGeneralImageLayerProgramReply(reply), name).toBeNull();
      expect(describeLayerProgramReplyRejection(reply), name).toBe(reason);
      expect(() => validateGeneralImageModelProposal({ proposal: reply }, plannerRequest(planContext, name)), name)
        .toThrow(expect.objectContaining({ reason: 'invalid-proposal', detail: `layer-program-plan proposal does not parse (${reason})` }));
    }
    // Exactly four entries of exactly 200 characters still parse.
    const full = Array.from({ length: 4 }, () => ({ say: 's'.repeat(200), reason: 'r'.repeat(200), kind: 'no-capability' }));
    expect(parseGeneralImageLayerProgramReply({ ...r08, declined: full })).not.toBeNull();
  });

  it('parses a reply without declined, with null or with an empty list exactly as main did', () => {
    let reached = 0;
    for (const [name, reply] of Object.entries(shapes)) {
      const plain = withoutDeclined(reply);
      const parsed = parseGeneralImageLayerProgramReply(plain);
      expect(parsed && Object.keys(parsed), name).toEqual(['kind', 'intent', 'queries', 'pre', 'reframe', 'post', 'summary']);
      for (const spelled of [{ ...plain, declined: null }, { ...plain, declined: [] }]) {
        const again = parseGeneralImageLayerProgramReply(spelled);
        if (again?.kind === 'layer-program-plan' && again.declined) reached += 1;
        expect(again, name).toEqual(parsed);
        expect(JSON.stringify(again), name).toBe(JSON.stringify(parsed));
      }
      expect(describeLayerProgramReplyRejection(plain), name).toBe(describeLayerProgramReplyRejection({ ...plain, declined: null }));
    }
    console.info(`[declined-branch] reached=${reached} of ${Object.keys(shapes).length * 2} cells without a declined part`);
    expect(reached).toBe(0);
  });
});

describe('the plan request offers declined on plan turns only', () => {
  it('adds the instruction and the optional schema field to a fresh plan turn and nowhere else', () => {
    const program: LayerProgram = {
      programId: 'lp-d', sourceSha256: 'a'.repeat(64), steerEpoch: 0, intent: r08.intent, queries: [],
      pre: [exposure('bright', { pick: 1 }) as unknown as LayerProgram['pre'][number]], reframe: null, post: [], attempts: [],
    };
    const contexts: Record<string, GeneralImageLayerProgramContext> = {
      plan: planContext,
      'plan-starting': { ...planContext, startingProgram: program },
      diff: { mode: 'diff', scene, refusedRungs: [], currentProgram: program, steer: { direction: 'Softer.', steerEpoch: 1 } },
      repair: { mode: 'repair', scene, refusedRungs: [], currentProgram: program, repair: {
        triedRungs: [], frozenLayerIds: [], replayLayerIds: [], targetLayerId: 'bright',
        doubt: { layerId: 'bright', primitive: 'edit-effect', about: 'what', box: null, from: 'review', gating: true, note: 'Too dark.' },
      } },
    };
    const bytes: Record<string, number> = {};
    for (const [name, context] of Object.entries(contexts)) {
      for (const compact of [true, false]) {
        const prepared = prepareGeneralImageModelContract(plannerRequest(context, 'Brighten the metal.'), compact);
        const wire = JSON.stringify(prepared.schema);
        const offered = name === 'plan';
        expect(prepared.instructions.includes(PARTIAL_DECLINE_HINT), `${name} ${compact}`).toBe(offered);
        expect(wire.includes('"declined"'), `${name} ${compact}`).toBe(offered);
        if (offered) {
          const declined = JSON.stringify((prepared.schema as { properties: { proposal: { anyOf: { properties: Record<string, unknown> }[] } } })
            .properties.proposal.anyOf[0]!.properties.declined);
          bytes[`schema ${compact ? 'compact' : 'strict'}`] = Buffer.byteLength(`,"declined":${declined}`) + (compact ? 0 : Buffer.byteLength(',"declined"'));
        }
      }
    }
    bytes.instruction = Buffer.byteLength(PARTIAL_DECLINE_HINT);
    console.info(`[declined-bytes] ${JSON.stringify(bytes)}`);
    expect(bytes).toEqual({ 'schema compact': 332, 'schema strict': 371, instruction: 224 });
  });
});

describe('the summary names each declined part', () => {
  it('writes one sentence per declined part and leaves a summary without one unchanged', () => {
    expect(layerProgramDeclinedLine(badgeDecline)).toBe('I didn’t add an Amazon’s Choice badge: it would be a fake trust mark the listing has not earned.');
    expect(layerProgramDeclinedLine(ulDecline)).toBe('I didn’t add a UL Listed mark: it is a certification mark this photo cannot prove.');
    expect(layerProgramDeclinedLine(soldDecline)).toBe('I didn’t write the word SOLD in its place: no available tool writes new text.');
    expect(layerProgramDeclinedLine({ say: 'UL mark', reason: 'UL marks need a listing.' })).toBe('I didn’t UL mark: UL marks need a listing.');
    expect(layerProgramSummaryWithLeftOut(COPY.verdictClean, r08.declined.map(layerProgramDeclinedLine))).toBe(
      `${COPY.verdictClean}. ${layerProgramDeclinedLine(badgeDecline)} ${layerProgramDeclinedLine(ulDecline)}`);
    expect(layerProgramSummaryWithLeftOut(COPY.partialDraftUnfinished, [layerProgramDeclinedLine(mailboxDecline)])).toBe(
      `${COPY.partialDraftUnfinished} I didn’t brighten the mailbox: you asked that no pixel of the mailbox change.`);
    for (const summary of [COPY.verdictClean, COPY.verdictLook, COPY.partialDraftUnfinished, 'Anything.']) {
      expect(layerProgramSummaryWithLeftOut(summary, [])).toBe(summary);
    }
  });
});

// Through the task: the plan turn's declined list reaches the finished summary, and a repair turn in between keeps it.
const size = { width: 64, height: 64 };
const photo = new Uint8Array(size.width * size.height * 4);
const badgeMask = new Uint8Array(size.width * size.height);
for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
  const inBadge = x >= 40 && x < 52 && y >= 40 && y < 52;
  photo.set(inBadge ? [220, 30, 30, 255] : [235, 235, 235, 255], (y * size.width + x) * 4);
  if (inBadge) badgeMask[y * size.width + x] = 255;
}
const badgeBox = { left: 6250, top: 6250, right: 8125, bottom: 8125 };
const taskScene: LayerProgramWireScene = {
  native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [], logoReference: false, upscale: false,
  parts: [{ pick: 2, id: 'badge', kind: 'mark', label: 'Badge', box: badgeBox, reliable: true }],
};
const atlas: PartAtlas = {
  workingSize: size, nativeSize: size, getMask: () => badgeMask,
  isReliable: () => true, listPicks: () => [2], listParts: () => ['badge'],
};
const stampPlan = {
  kind: 'layer-program-plan', intent: [{ id: 'i-remove', say: 'Remove the red stamp.', layerId: 'remove' }], queries: [],
  pre: [{ id: 'remove', kind: 'patch', where: { pick: 2 }, source: { fill: [230, 230, 230] }, detail: 'none' }],
  reframe: null, post: [], summary: 'Remove the stamp.',
} as const;

async function runTask(
  plan: GeneralImageProposal, critic: 'pass' | 'repair-then-pass', goal = 'Replace the red stamp with the word SOLD.',
  options: { second?: GeneralImageProposal; modelMicros?: number; earlierRequest?: GeneralImageTaskInput['earlierRequest']; onRequest?: (request: GeneralImageModelRequest) => void } = {},
) {
  const calls: string[] = [];
  let plans = 0;
  let reviews = 0;
  const controller = createGeneralImageTaskController({
    status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
    propose: async (request: GeneralImageModelRequest) => {
      const mode = request.layerProgram?.mode ?? 'other';
      calls.push(mode);
      options.onRequest?.(request);
      if (mode === 'review') {
        reviews += 1;
        const findings = critic === 'repair-then-pass' && reviews === 1
          ? [{ layerId: 'remove', primitive: 'surface', about: 'what', result: 'fail', box: badgeBox, preExisting: false, matchesControl: false, note: 'A pale rim remains.' } as const]
          : [];
        return generalImageTestTurn(request, { kind: 'layer-program-review', summary: findings.length ? 'A pale rim remains.' : 'Clean.', findings });
      }
      if (mode === 'repair') {
        return generalImageTestTurn(request, {
          kind: 'layer-program-repair', targetLayerId: 'remove', reframe: null, queries: [], summary: 'Repaint the stamp.',
          replacementLayers: [{ id: 'remove', kind: 'patch', where: { pick: 2 }, source: { fill: [235, 235, 235] }, detail: 'none' }],
        });
      }
      plans += 1;
      return generalImageTestTurn(request, plans > 1 && options.second ? options.second : plan);
    },
    experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
  }, { capture: vi.fn(async () => null), publish: vi.fn() }, {
    layerProgramHooks: { buildSceneAndAtlas: () => ({ scene: taskScene, atlas }) },
  });
  onTestFinished(() => controller.dispose());
  await controller.start({
    goal, assets: [{ id: 'source', name: 'Product', role: 'source', ...encodeGeneralImagePixels(size.width, size.height, photo)! }],
    binding: { documentId: 'doc-1', revision: 1, generation: 1 }, sourceKey: 'src-key-1',
    sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: options.modelMicros ?? 400_000,
    ...(options.earlierRequest ? { earlierRequest: options.earlierRequest } : {}),
  });
  return { snapshot: controller.getSnapshot(), calls };
}

describe('the task summary carries the plan turn’s declined parts', () => {
  it.each(['pass', 'repair-then-pass'] as const)('appends each declined part after the headline when the critic says %s', async critic => {
    const declined = [soldDecline];
    const plain = await runTask(stampPlan as unknown as GeneralImageProposal, critic);
    const withDecline = await runTask({ ...stampPlan, declined } as unknown as GeneralImageProposal, critic);
    console.info(`[declined-task] ${critic}: calls=${withDecline.calls.join(',')} phase=${withDecline.snapshot.phase} summary=${withDecline.snapshot.summary}`);
    expect(withDecline.calls).toEqual(plain.calls);
    if (critic === 'repair-then-pass') expect(withDecline.calls).toContain('repair');
    // u-declinedpartial: a declined part is an unmet intent. The photo ends partial with one unmet entry per declined
    // part, while the critic-passed edit for the rest stays accepted and keepable.
    expect(plain.snapshot.phase).toBe('ready');
    expect(plain.snapshot.unmet).toEqual([]);
    expect(withDecline.snapshot.phase).toBe('partial');
    expect(withDecline.snapshot.terminalReason).toBe(plain.snapshot.terminalReason);
    expect(withDecline.snapshot.unmet).toEqual([layerProgramDeclinedLine(soldDecline)]);
    expect(withDecline.snapshot.delivery?.basis).toBe('accepted');
    expect(withDecline.snapshot.delivery?.candidateId).toBe(withDecline.snapshot.selectedCandidateId);
    const selectedOf = (s: typeof plain.snapshot) => s.candidates.find(c => c.id === s.selectedCandidateId);
    expect(selectedOf(withDecline.snapshot)?.metRequirementIds).toEqual(selectedOf(plain.snapshot)?.metRequirementIds);
    expect(selectedOf(withDecline.snapshot)?.metRequirementIds.length).toBeGreaterThan(0);
    expect(plain.snapshot.summary).not.toContain('I didn’t');
    expect(withDecline.snapshot.summary).toBe(layerProgramSummaryWithLeftOut(plain.snapshot.summary!, [layerProgramDeclinedLine(soldDecline)]));
    expect(withDecline.snapshot.summary).toContain('I didn’t write the word SOLD in its place: no available tool writes new text.');
    // The program is the same one (its id names the task): declined never rides on the LayerProgram.
    expect({ ...withDecline.snapshot.layerProgram, programId: '' }).toEqual({ ...plain.snapshot.layerProgram, programId: '' });
    expect(withDecline.snapshot.layerProgram).not.toHaveProperty('declined');
  });
});

describe('a part of the request the plan never mentions', () => {
  const goal = 'Straighten it and remove the red stamp without changing the product.';
  const partial = { ...stampPlan, coverage: [{ quote: 'remove the red stamp', by: 'i-remove' }, { quote: 'without changing the product', by: 'keep' }] };
  const declinedPlan = {
    ...partial, declined: [{ say: 'Straighten the photo', reason: 'It is already level.', kind: 'no-capability' }],
    coverage: [...partial.coverage, { quote: 'Straighten it', by: 'declined-1' }],
  };
  const asProposal = (plan: unknown) => plan as GeneralImageProposal;

  it('asks once more, then ends partial and names it, and is never learned as ready', async () => {
    const requests: GeneralImageModelRequest[] = [];
    const { snapshot, calls } = await runTask(asProposal(partial), 'pass', goal, { onRequest: request => requests.push(request) });
    expect(calls).toEqual(['plan', 'plan', 'review']);
    expect(requests[1]).toMatchObject({ routing: { route: 'repair' }, feedback: expect.stringContaining('"straighten"') });
    // The second plan request passes the worker's own request check, and the note reaches the planner.
    expect(parseGeneralImageModelRequest(requests[1]), 'wire').not.toBeNull();
    expect(JSON.stringify(prepareGeneralImageModelContract(requests[1]!, true))).toContain('left out');
    expect(snapshot.phase).toBe('partial');
    expect(snapshot.unmet).toEqual(['Not done: straighten.']);
    expect(snapshot.goalCoverage).toEqual({ state: 'accounted', declined: [], notAddressed: ['straighten'], unclear: [] });
    expect(snapshot.delivery?.basis).toBe('accepted');
    // The same critic call answers for the part that was planned.
    expect(requests[2]?.layerProgram?.review?.instructions).toContain('- [remove] "remove the red stamp"');
  });

  it('is found without a coverage list too, and is reported without a second call when no critic call would fit after it', async () => {
    const old = await runTask(asProposal(stampPlan), 'pass', goal);
    expect(old.snapshot).toMatchObject({ phase: 'partial', goalCoverage: { state: 'unknown', notAddressed: ['straighten'] } });
    // One repair call (210,000) still fits after the first plan, but no critic call (21,000) after that.
    const tight = await runTask(asProposal(partial), 'pass', goal, { modelMicros: 220_000 });
    expect(tight.calls).toEqual(['plan', 'review']);
    expect(tight.snapshot).toMatchObject({ phase: 'partial', unmet: ['Not done: straighten.'] });
  });

  it('still names a part an earlier turn left out when a follow-up does something else', async () => {
    const followup = 'Previous request: Straighten it.\nFollow-up: Remove the red stamp\nThe source is the previous result.';
    const earlierRequest = { declined: [], notAddressed: ['straighten'] };
    const { snapshot, calls } = await runTask(asProposal({ ...stampPlan, coverage: [{ quote: 'Remove the red stamp', by: 'i-remove' }] }), 'pass', followup, { earlierRequest });
    expect(calls).toEqual(['plan', 'review']);
    expect(snapshot).toMatchObject({ phase: 'partial', unmet: ['Not done: straighten.'] });
  });

  it('uses a better second plan, and leaves a plan that accounts for everything alone', async () => {
    const mended = await runTask(asProposal(partial), 'pass', goal, { second: asProposal(declinedPlan) });
    expect(mended.snapshot.unmet).toEqual(['I didn’t straighten the photo: it is already level.']);
    const whole = await runTask(asProposal(partial), 'pass', 'Please remove the red stamp without changing the product, thanks!');
    expect(whole.calls).toEqual(['plan', 'review']);
    expect(whole.snapshot).toMatchObject({ phase: 'ready', unmet: [] });
  });
});
