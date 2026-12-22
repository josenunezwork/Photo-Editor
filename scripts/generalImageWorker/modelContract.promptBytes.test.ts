import { describe, expect, it } from 'vitest';
import type { GeneralImageLayerProgramContext, LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { projectAgyRequest } from './agyCliProtocol';
import { prepareGeneralImageModelContract } from './modelContract';

// Text bytes the agy Hydrogen planner reads per LayerProgram turn, images excluded. Pinned so a prompt change shows its size.
const scene: LayerProgramWireScene = {
  native: { width: 1000, height: 800 },
  working: { width: 1000, height: 800 },
  backdrop: 'plain',
  subject: { x: 150, y: 100, width: 500, height: 600 },
  tilt: 0.8,
  corners: ['bottom-right'],
  logoReference: false,
  upscale: true,
  markRemoval: true,
  localSkills: 'qualified',
  localSkillSegmentation: true,
  inpaintDonorAvailable: true,
  inpaintLamaAvailable: true,
  generativeEditAvailable: true,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Tan locker', box: { left: 1500, top: 1250, right: 6500, bottom: 8750 }, reliable: true,
      luma: 152, rgb: [189, 150, 104], periodic: true },
    { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'White studio backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true,
      luma: 238, rgb: [240, 239, 236] },
    { pick: 3, id: 'corner_bottom_right', kind: 'mark', label: 'Corner badge', box: { left: 7800, top: 8200, right: 9800, bottom: 9800 }, reliable: true },
  ],
};

const program: LayerProgram = {
  programId: 'lp-bytes',
  sourceSha256: 'a'.repeat(64),
  steerEpoch: 0,
  intent: [{ id: 'i1', say: 'Remove the sticker.', layerId: 'fix' }],
  queries: [{ id: 'sticker', query: { kind: 'find', noun: 'red sticker', count: 'one' } }],
  pre: [{ id: 'fix', kind: 'patch', where: { part: 'sticker' }, source: { inpaint: 'lama' }, detail: 'none' }],
  reframe: null,
  post: [],
  attempts: [],
};
const doubt = { layerId: 'fix', primitive: 'seam', about: 'where', box: null, from: 'review', gating: true, note: 'Halo.' } as const;

function request(layerProgram: GeneralImageLayerProgramContext, goal = 'Remove the red sticker and brighten the locker.'): GeneralImageModelRequest {
  return {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'lp-bytes', intentEpoch: 0, role: 'planner', goal,
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' },
    shareEvidence: true, planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 200_000,
    previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
    requirements: [{ id: 'req-1', text: goal, status: 'open' }], remainingInspections: 0, remainingExperiments: 6,
    assets: [{ id: 'source', role: 'source', name: 'Locker', width: 1000, height: 800 }], previews: [], layerProgram,
  };
}

const repairBase = { triedRungs: [], frozenLayerIds: [], replayLayerIds: [] };
const turns: Record<string, GeneralImageModelRequest> = {
  plan: request({ mode: 'plan', scene, refusedRungs: [] }),
  'plan-narrow': request({ mode: 'plan', scene, refusedRungs: [], narrowAdjustSubset: true }),
  repair: request({ mode: 'repair', scene, refusedRungs: [], currentProgram: program, repair: { ...repairBase, targetLayerId: 'fix', doubt } }),
  'repair-findings': request({ mode: 'repair', scene, refusedRungs: [], currentProgram: program, repair: {
    ...repairBase, targetLayerId: 'fix', doubt, openFindings: [{ findingId: 'f1', targetLayerId: 'fix', doubt }],
  } }),
  diff: request({ mode: 'diff', scene, refusedRungs: [], currentProgram: program, steer: { direction: 'Back off a little.', steerEpoch: 1 } }),
  point: request({ mode: 'point', scene, refusedRungs: [], point: {
    queryId: 'sticker', query: { kind: 'find', noun: 'red sticker', count: 'one' },
    candidatePicks: [{ pick: 4, label: 'Red sticker', box: { left: 100, top: 100, right: 900, bottom: 900 } }, { pick: 5, label: 'Red label', box: { left: 2000, top: 100, right: 2900, bottom: 900 } }],
  } }),
  review: request({ mode: 'review', scene, refusedRungs: [], review: { instructions: 'Review the patch.', allowedLayerIds: ['fix'] } }),
};

// One repair turn per target family (tl3-repairscope); `repair` above is the removal family (an inpaint patch).
const familyLayers = {
  tone: { id: 'tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.2 }, opacity: 1 } },
  mark: { id: 'logo', kind: 'patch', where: { pick: 3 }, source: { asset: 'logo', fit: 'contain' }, detail: 'none' },
  background: { id: 'shadow', kind: 'patch', where: { part: 'backdrop' }, source: { op: 'studio-shadow', params: { light: 'top-front', strength: 0.5 } }, detail: 'none' },
  unscoped: { id: 'gen', kind: 'patch', where: { pick: 3 }, source: { generative: { prompt: 'Clean the corner.', refs: [] } }, detail: 'none' },
} as const;
function familyRepair(layer: LayerProgram['pre'][number] | null, sceneOverride: Partial<LayerProgramWireScene> = {}): GeneralImageModelRequest {
  const targetLayerId = layer?.id ?? 'reframe';
  const currentProgram: LayerProgram = layer
    ? { ...program, pre: [...program.pre, layer] }
    : { ...program, reframe: { kind: 'crop', box: { left: 1000, top: 500, right: 7000, bottom: 9500 }, width: 0, height: 0, margin: 0.05, padding: 'auto' } };
  return request({ mode: 'repair', scene: { ...scene, ...sceneOverride }, refusedRungs: [], currentProgram,
    repair: { ...repairBase, targetLayerId, doubt: { ...doubt, layerId: targetLayerId } } });
}
const familyTurns: Record<string, GeneralImageModelRequest> = {
  removal: turns.repair!,
  tone: familyRepair(familyLayers.tone),
  mark: familyRepair(familyLayers.mark, { logoReference: true }),
  background: familyRepair(familyLayers.background),
  geometry: familyRepair(null),
  unscoped: familyRepair(familyLayers.unscoped),
  // tl10-offertrim: a frame-extension post layer under an expand frame, the reframe frozen.
  extension: request({ mode: 'repair', scene, refusedRungs: [], currentProgram: { ...program,
    reframe: { kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: null, padding: 'auto', expand: { left: 0, top: 0, right: 250, bottom: 0 } },
    post: [{ id: 'outpaint', kind: 'patch', where: { part: 'frame-extension' }, source: { fill: 'match-ring' }, detail: 'none' }] },
  repair: { ...repairBase, frozenLayerIds: ['reframe'], targetLayerId: 'outpaint', doubt: { ...doubt, layerId: 'outpaint' } } }),
};

function measure(req: GeneralImageModelRequest) {
  const projected = projectAgyRequest(req);
  const texts = projected.promptBlocks.flatMap(block => block.type === 'text' ? [block.text] : []);
  const declarations = texts.find(text => text.startsWith('Adjustment parameter declarations')) ?? '';
  return {
    total: Buffer.byteLength(projected.systemAppend) + texts.reduce((sum, text) => sum + Buffer.byteLength(text), 0),
    schema: Buffer.byteLength(projected.schemaText),
    declarations: Buffer.byteLength(declarations),
    metadata: Buffer.byteLength(projected.stableMetadata),
  };
}

describe('LayerProgram agy prompt bytes', () => {
  it('pins a plan turn whose scene measured JPEG artefacts, with no compression wording', () => {
    const plain = measure(turns.plan!);
    const measuredTurn = measure(request({ mode: 'plan', scene: { ...scene, compressionArtefacts: true }, refusedRungs: [] }));
    console.info(`[prompt-bytes] compression-measured ${JSON.stringify(measuredTurn)} over plan +${measuredTurn.total - plain.total}`);
    expect(measuredTurn).toEqual(COMPRESSION_MEASURED_PINNED);
    expect(measuredTurn.metadata - plain.metadata).toBeGreaterThan(0);
  });

  it('pins the text bytes of each turn mode', () => {
    const measured = Object.fromEntries(Object.entries(turns).map(([mode, req]) => [mode, measure(req)]));
    console.info(`[prompt-bytes] ${JSON.stringify(measured)}`);
    expect(measured).toEqual(PINNED);
  });

  it('pins each repair family below the whole-menu repair turn', () => {
    const measured = Object.fromEntries(Object.entries(familyTurns).map(([family, req]) => [family, measure(req).total]));
    console.info(`[repair-family-bytes] ${JSON.stringify(measured)}`);
    expect(measured).toEqual(FAMILY_PINNED);
    for (const family of ['removal', 'tone', 'mark', 'background', 'geometry', 'extension']) expect(measured[family]).toBeLessThan(measured.unscoped!);
  });
});

// Before this lane (main 4aedd7ccf): plan 26448, plan-narrow 26307, repair 25594, repair-findings 26238, diff 26637, point 5332, review 2670.
/** Every `{ op }` the schema's patch source admits, in order. */
function schemaOps(req: GeneralImageModelRequest): string[] {
  const schema = JSON.stringify(prepareGeneralImageModelContract(req, true).schema);
  return [...schema.matchAll(/"op":\{"type":"string","enum":\["([a-z-]+)"\]\}/g)].map(match => match[1]!);
}
const menuOps = (req: GeneralImageModelRequest) =>
  Object.keys((JSON.parse(prepareGeneralImageModelContract(req, true).metadata) as { operations?: object }).operations ?? {});

describe('LayerProgram operations offer', () => {
  it('offers the same patch ops in the schema and the operations menu, never a geometry op', () => {
    const plain = turns.plan!;
    const glare = request({ mode: 'plan', scene, refusedRungs: [] }, 'Reduce the glare and fix the JPEG blockiness.');
    console.info(`[offer] plain=${schemaOps(plain).join(',')} glare=${schemaOps(glare).join(',')}`);
    for (const req of [plain, glare, turns.repair!, turns.diff!]) {
      expect(schemaOps(req)).toEqual(menuOps(req));
      for (const geometry of ['frame', 'straighten', 'upscale']) expect(schemaOps(req)).not.toContain(geometry);
    }
    expect(schemaOps(plain)).not.toContain('repair-glare');
    expect(schemaOps(plain)).not.toContain('repair-compression');
    expect(schemaOps(glare)).toEqual(expect.arrayContaining(['repair-glare', 'repair-compression']));
    const glareLayer = { id: 'glare', kind: 'patch', where: { part: 'whole-photo' }, source: { op: 'repair-glare', params: {} }, detail: 'none' } as const;
    // A repair of the glare layer keeps its op on offer; a repair of another family's layer does not (tl3-repairscope).
    const kept = request({ mode: 'repair', scene, refusedRungs: [], currentProgram: { ...program, pre: [...program.pre, glareLayer] },
      repair: { ...repairBase, targetLayerId: 'glare', doubt: { ...doubt, layerId: 'glare' } } });
    expect(schemaOps(kept)).toContain('repair-glare');
    expect(menuOps(kept)).toContain('repair-glare');
    const other = request({ mode: 'repair', scene, refusedRungs: [], currentProgram: { ...program, pre: [...program.pre, glareLayer] },
      repair: { ...repairBase, targetLayerId: 'fix', doubt } });
    expect(schemaOps(other)).not.toContain('repair-glare');
  });

  it('offers harmonize-appearance only on composite or scene-light wording', () => {
    const ask = (goal: string, directions: string[] = []) => {
      const req = request({ mode: 'plan', scene, refusedRungs: [] }, goal);
      return { ...req, userDirections: directions };
    };
    for (const goal of ['Remove the sticker.', 'Brighten the locker a little.', 'Fix the white balance.', 'Make the colours richer.',
      'Composite the cutout onto the wooden floor with a shadow.']) {
      expect(schemaOps(ask(goal))).not.toContain('harmonize-appearance');
      expect(prepareGeneralImageModelContract(ask(goal), true).instructions).not.toContain('harmonize-appearance');
    }
    for (const goal of ['Match the pasted locker’s lighting and white balance to the room.', 'Harmonize the composite.',
      'Blend the product in so it looks like it belongs.', 'Relight the cutout to fit the scene.']) {
      const req = ask(goal);
      expect(schemaOps(req)).toContain('harmonize-appearance');
      expect(menuOps(req)).toContain('harmonize-appearance');
      expect(prepareGeneralImageModelContract(req, true).instructions).toContain('op harmonize-appearance');
    }
    expect(schemaOps(ask('Make it look better.', ['the pasted box is too blue for the room, match its colour cast']))).toContain('harmonize-appearance');
    // A look reference attached for match-reference-look is not a composite to harmonize.
    const reference = request({ mode: 'plan', scene: { ...scene, toneReference: true }, refusedRungs: [] }, 'Match the lighting of the attached photo.');
    expect(schemaOps(reference)).not.toContain('harmonize-appearance');
    // A program that already runs the op keeps it on offer for its repair.
    const layer = { id: 'match', kind: 'patch', where: { pick: 1 }, source: { op: 'harmonize-appearance', params: { mode: 'wb-and-tone', strength: 0.75 } }, detail: 'none' } as const;
    const kept = request({ mode: 'repair', scene, refusedRungs: [], currentProgram: { ...program, pre: [...program.pre, layer] },
      repair: { ...repairBase, targetLayerId: 'match', doubt: { ...doubt, layerId: 'match' } } });
    expect(schemaOps(kept)).toContain('harmonize-appearance');
  });

  it('never offers the artistic adjust ops or the baked adjust-tone-colour patch', () => {
    const declarations = prepareGeneralImageModelContract(turns.plan!, true).declarations!;
    const declared = Object.keys((JSON.parse(declarations.slice(declarations.indexOf('{'))) as { adjustParams: object }).adjustParams);
    expect(declared).toEqual(expect.arrayContaining(['levels', 'hue-saturation', 'color-balance']));
    for (const op of ['sepia', 'posterize', 'threshold', 'invert-perceptual']) expect(declared).not.toContain(op);
    for (const req of [turns.plan!, turns.repair!, turns.diff!]) expect(schemaOps(req)).not.toContain('adjust-tone-colour');
  });

  it('declares only the adjust ops the narrowed schema allows', () => {
    const narrow = prepareGeneralImageModelContract(turns['plan-narrow']!, true).declarations!;
    const declared = Object.keys((JSON.parse(narrow.slice(narrow.indexOf('{'))) as { adjustParams: object }).adjustParams);
    expect(declared).toEqual(['exposure', 'brightness-contrast', 'shadows-highlights', 'color-temperature', 'vibrance']);
    // The full declaration stays one fixed block across photos and turns, so its cached prefix holds.
    expect(prepareGeneralImageModelContract(turns.plan!, true).declarations).toBe(prepareGeneralImageModelContract(turns.diff!, true).declarations);
  });

  it('sends a point turn no operations menu', () => {
    expect(JSON.parse(prepareGeneralImageModelContract(turns.point!, true).metadata)).not.toHaveProperty('operations');
    expect(JSON.parse(prepareGeneralImageModelContract(turns.plan!, true).metadata)).toHaveProperty('operations');
  });

  it('gives the LayerProgram remove-mark its own copy without the v2 one-operation rule', () => {
    const menu = (JSON.parse(prepareGeneralImageModelContract(turns.plan!, true).metadata) as { operations: Record<string, string> }).operations;
    expect(menu['remove-mark']).not.toContain('with no other operations');
    expect(menu['remove-mark']).not.toContain('Do not choose a technique');
  });
});

// tl2-harmonizewire (main 8b14e4dd7: plan 23777, plan-narrow 22334, repair 22923, repair-findings 23567, diff 23966): levels,
// hue-saturation and color-balance declarations (+497 B) and their one-line guidance, minus sepia, posterize, threshold,
// invert-perceptual and the adjust-tone-colour patch op (schema -582 B, menu -188 B): net -113 to -760 B per turn.
// tl10-defshoist (2026-12-08, main 869f02fbc: plan 23630, plan-narrow 21540, diff 23594; repair, repair-findings, point
// and review unchanged): plan turns share part refs and rects under $defs as repair and diff do, and every sharing turn
// adds rgb; a leaf used once is written inline instead. The schema accepts the same values: plan -2548 B, diff -489 B.
// tl10-offertrim (2026-12-08, main 5d4a2a42d: plan 21082, plan-narrow 18992, repair 14422, repair-findings 15089, diff 23105;
// point and review unchanged): `blend` left the patch layer schema (-347 B on every plan, diff and repair turn), and a
// repair with no tone target offers and declares the five tone adjust ops (schema -131 B, declarations -1799 B).
// tl11-personselgate (2026-12-08, main 88a6443f5: plan 20735, plan-narrow 18645): a scene without the person's mark
// (this fixture has none) leaves the person-selection query out of the plan schema, -177 B; every other turn unchanged.
// q4-reframepad (2026-12-09, main 90e67c7d18: plan 20558, plan-narrow 18468, diff 22758): the crop hint tells the planner
// to pad with the backdrop when the whole subject and its margin must stay, instead of refusing by default, +199 B.
// es-planprompt (2026-12-11, main 34e9536af: plan 20757, plan-narrow 18667, repair 12145, repair-findings 12812, diff
// 22957): the adjust-parameter declarations write each bound as [min,max] instead of {"kind","min","max"}; every bound
// and choice is kept (-1156 B on a whole-menu declaration, -206 B on the five tone ops). Point and review declare none.
const PINNED = {
  // ag-partialdecline (2026-12-11): plan turns gain the optional declined list (+332 B schema) and its instruction (+224 B).
  // ag-mirrorplan (2026-12-11): the frame reframe offers mirror and keepReadable (+784 B schema on plan, diff and geometry).
  // cx-mb-textoverlay (2026-12-18): the overlay-strokes query variant (+172 B schema) and its local-removal hint
  // (+296 B on plan turns, +222 B on repair and diff turns); point and review unchanged.
  // cx-mb-eng-dropped (2026-12-22): both plan turns gain the coverage list (+217 B schema) and its instruction (+338 B); others unchanged.
  plan: { total: 21964, schema: 13827, declarations: 1366, metadata: 2830 },
  'plan-narrow': { total: 20824, schema: 13696, declarations: 517, metadata: 2830 },
  repair: { total: 12333, schema: 7606, declarations: 517, metadata: 2013 },
  'repair-findings': { total: 13000, schema: 7794, declarations: 517, metadata: 2188 },
  diff: { total: 22979, schema: 15133, declarations: 1366, metadata: 3328 },
  point: { total: 2685, schema: 814, declarations: 0, metadata: 1228 },
  review: { total: 2670, schema: 994, declarations: 0, metadata: 100 },
};

// tl3-repairscope (main 2c82723ac: repair 22650, repair-findings 23294; plan and diff unchanged): a repair turn offers only
// its target family's sources, queries and (for geometry only) reframe, in the schema and the operations menu. A target
// with no family (a generative patch) keeps the whole menu: `unscoped` is that turn with one more layer in its program.
// tl4-partqueries2 (main 663b53901: repair 14709, repair-findings 15376, diff 23881; tone 14100, mark 15853, background
// 16264, geometry 15309, unscoped 22966): repair and diff share part refs, rects and points under $defs (schema -530 B)
// and offer the inner ring (px -64..-1); removal, mark, diff and unscoped repairs add sam-points, scattered-defects,
// attached-shadow and color-region with one sentence each. Every repair and diff turn is smaller; plan is byte-identical.
// tl5-vocabtraps (main b970cb84b: plan 23812, plan-narrow 21722, repair 14604, repair-findings 15271, diff 23776; tone
// 12469, mark 15748, background 14633, geometry 13907, unscoped 22861): the capability-mask query variant left every
// schema (no production host resolves it), -182 B on every turn that offers queries beyond find; a logo turn splits
// corner-inset into its own source variant without finish or box (+148 B), so the mark repair is -34 B. Geometry
// offers only find and is byte-identical, as are point and review.
// tl10-defshoist (2026-12-08, main 869f02fbc: tone 12287, mark 15714, background 14451, geometry 13907, unscoped 22679;
// removal unchanged): rgb is shared where a turn uses it twice, and a leaf used once is inline (tone and background
// -31 B, mark -299 B, geometry and unscoped -489 B).
// tl10-offertrim (2026-12-08, main 5d4a2a42d: removal 14422, tone 12256, mark 15415, background 14420, geometry 13418,
// unscoped 22190, extension 13573): no turn offers `blend` (-347 B each); removal, mark, background and both geometry
// repairs offer and declare the five tone adjust ops (-1930 B more); a reframe repair drops fill, inpaint and the
// extension hint (-847 B more), and a frame-extension repair sends reframe null (-2722 B more).
// tl11-personselgate (2026-12-08, main 88a6443f5: tone 11909, background 12143): without the person's mark the tone and
// background repairs leave out person-selection, -177 B each; removal, mark, geometry, unscoped and extension unchanged.
// es-planprompt (2026-12-11): compact adjust declarations, -206 B on each five-tone-op family, -1156 B unscoped.
// cx-mb-textoverlay (2026-12-18): removal, mark and unscoped repairs offer overlay-strokes, +394 B each; others unchanged.
const FAMILY_PINNED = { removal: 12333, tone: 10576, mark: 13326, background: 11760, geometry: 10872, unscoped: 21865, extension: 8368 };

// tl4-surfacestats (main 23960286c: plan 23664, plan-narrow 21574, diff 23693; tone 13912, background 16076, unscoped
// 22778): the fixture's locker and backdrop now carry measured luma/rgb (locker also periodic; the corner badge, a mark,
// carries none): +45 B and +33 B of scene metadata, +110 B for the one-sentence hint, -40 B cut from the plan copy
// ("(no GoalSpec or checklists)", "in one turn"). Plan +148, diff and the retoning repairs +188. Removal, mark and
// geometry repairs, point and review send no facts and stay byte-identical.

// tl12-compressionscene (2026-12-08): a plan turn whose scene measured JPEG artefacts (no compression wording) adds the
// existing repair-compression menu entry, its schema enum value and the one-sentence hint; the scene key itself is never
// sent: +856 B over `plan` (schema +228, operations menu metadata +379, hint +249). Undetected photos are byte-identical
// (every pin above unchanged).
// ag-partialdecline (2026-12-11): +332 B schema, +224 B instruction (the plan's optional declined list).
// cx-mb-textoverlay (2026-12-18): +468 B, as on `plan`.
// cx-mb-eng-dropped (2026-12-22): +555 B, as on `plan`.
const COMPRESSION_MEASURED_PINNED = { total: 22820, schema: 14055, declarations: 1366, metadata: 3209 };

// ag-genadmit2: the needsNewPixels hint and schema field appear only on a plan turn whose generative Source was withheld
// although the scene has the image service; every pinned turn above stays byte-identical.
describe('needsNewPixels offer', () => {
  const hint = 'return layer-program-cannot-meet with needsNewPixels';
  const text = (req: GeneralImageModelRequest) => {
    const projected = projectAgyRequest(req);
    return { prompt: [projected.systemAppend, ...projected.promptBlocks.flatMap(block => block.type === 'text' ? [block.text] : [])].join('\n'), schema: projected.schemaText };
  };
  it('offers it on the withheld plan turn only', () => {
    const withheld = request({ mode: 'plan', scene, refusedRungs: ['source:generative'] });
    const offered = text(withheld);
    expect(offered.prompt).toContain(hint);
    expect(offered.schema).toContain('needsNewPixels');
    const noService = text(request({ mode: 'plan', scene: (({ generativeEditAvailable: _omit, ...rest }) => rest)(scene), refusedRungs: ['source:generative'] }));
    for (const other of [...Object.values(turns), ...Object.values(familyTurns)].map(text).concat(noService)) {
      expect(other.prompt).not.toContain(hint);
      expect(other.schema).not.toContain('needsNewPixels');
    }
    const plain = measure(request({ mode: 'plan', scene, refusedRungs: ['source:generative'] }));
    console.info(`[prompt-bytes] needsNewPixels offer ${JSON.stringify(plain)} over plan +${plain.total - measure(turns.plan!).total}`);
  });
});
