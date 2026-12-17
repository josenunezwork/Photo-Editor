import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  generalImageLayerProgramReplyAllowed,
  layerProgramRepairFamilies,
  parseGeneralImageLayerProgramReply,
  type GeneralImageLayerProgramContext,
  type LayerProgramWireScene,
} from '@/lib/automation/generalImage/layerProgramContract';
import type { Layer, LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { matchesJsonSchema } from '../engine-eval/replayLayerProgramAdmission';
import { prepareGeneralImageModelContract } from './modelContract';

// tl3-repairscope: a repair turn's schema offers only its target family's sources, queries and reframe. This replays repair
// replies and asserts the scoped schema still fits every reply that stays in its target's family; replies that switch
// family are counted, fall outside the schema, and admission refuses them too (tl8-admitoffered).

const scene: LayerProgramWireScene = {
  native: { width: 1000, height: 800 }, working: { width: 1000, height: 800 }, backdrop: 'plain',
  subject: { x: 150, y: 100, width: 500, height: 600 }, tilt: 0.8, corners: ['bottom-right'], logoReference: true, upscale: true,
  markRemoval: true, localSkills: 'qualified', localSkillSegmentation: true, inpaintDonorAvailable: true, inpaintLamaAvailable: true,
  generativeEditAvailable: true,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Locker', box: { left: 1500, top: 1250, right: 6500, bottom: 8750 }, reliable: true },
    { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'Backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true },
    { pick: 3, id: 'corner_bottom_right', kind: 'mark', label: 'Corner badge', box: { left: 7800, top: 8200, right: 9800, bottom: 9800 }, reliable: true },
  ],
};
const box = { left: 7800, top: 8200, right: 9800, bottom: 9800 };
const layers = {
  inpaint: { id: 'fix', kind: 'patch', where: { pick: 3 }, source: { inpaint: 'lama' }, detail: 'none' },
  tone: { id: 'tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.2 }, opacity: 1 } },
  recolor: { id: 'paint', kind: 'patch', where: { pick: 1 }, source: { op: 'recolor-surface', params: { ...box, red: 20, green: 60, blue: 160 } }, detail: 'none' },
  logo: { id: 'logo', kind: 'patch', where: { pick: 3 }, source: { asset: 'logo', fit: 'contain' }, detail: 'none' },
  shadow: { id: 'shadow', kind: 'patch', where: { part: 'backdrop' }, source: { op: 'studio-shadow', params: { light: 'top-front', strength: 0.5 } }, detail: 'none' },
  extension: { id: 'outpaint', kind: 'patch', where: { part: 'frame-extension' }, source: { fill: 'match-ring' }, detail: 'none' },
  generative: { id: 'gen', kind: 'patch', where: { pick: 3 }, source: { generative: { prompt: 'Clean the corner.', refs: [] } }, detail: 'none' },
} as const satisfies Record<string, Layer>;
const crop = { kind: 'crop', box: { left: 1000, top: 500, right: 7000, bottom: 9500 }, width: 0, height: 0, margin: 0.05, padding: 'auto' } as const;
const expand = { kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: null, padding: 'auto',
  expand: { left: 0, top: 0, right: 250, bottom: 0 } } as const;

interface Case { name: string; target: Layer | 'reframe'; reply: Record<string, unknown>; services?: boolean; sameFamily: boolean }
const repair = (targetLayerId: string, replacementLayers: unknown[], extra: Record<string, unknown> = {}) =>
  ({ kind: 'layer-program-repair', targetLayerId, queries: [], replacementLayers, reframe: null, summary: 'Repair.', ...extra });
const cases: Case[] = [
  { name: 'removal: inpaint to match-ring fill', target: layers.inpaint, sameFamily: true, reply: repair('fix', [{ ...layers.inpaint, source: { fill: 'match-ring' } }]) },
  { name: 'removal: donor inpaint on a mark-stroke query', target: layers.inpaint, sameFamily: true,
    reply: repair('fix', [{ ...layers.inpaint, where: { part: 'stroke' }, source: { inpaint: 'donor' } }], { queries: [{ id: 'stroke', query: { kind: 'mark-stroke', near: box } }] }) },
  { name: 'removal: remove-mark op with a protect find', target: layers.inpaint, sameFamily: true,
    reply: repair('fix', [{ ...layers.inpaint, protect: { part: 'hinge' }, source: { op: 'remove-mark', params: box } }], { queries: [{ id: 'hinge', query: { kind: 'find', noun: 'hinge', count: 'all' } }] }) },
  { name: 'removal: touch-up adjust over the patch', target: layers.inpaint, sameFamily: true,
    reply: repair('fix', [layers.inpaint, { id: 'touch', kind: 'adjust', where: { pick: 3 }, node: { type: 'exposure', params: { exposure: -0.1 } } }]) },
  { name: 'removal: generative patch', target: layers.inpaint, services: true, sameFamily: true,
    reply: repair('fix', [{ ...layers.inpaint, source: { generative: { prompt: 'Restore the panel.', refs: [] } } }]) },
  { name: 'tone: retoned adjust', target: layers.tone, sameFamily: true,
    reply: repair('tone', [{ ...layers.tone, node: { type: 'brightness-contrast', params: { brightness: 0.1 } } }]) },
  { name: 'tone: adjust to masked-tone with hardware protect', target: layers.tone, sameFamily: true,
    reply: repair('tone', [{ id: 'tone', kind: 'patch', where: { pick: 1 }, protect: { part: 'hw' }, source: { op: 'masked-tone', params: { exposureMilliEv: 300 } }, detail: 'none' }],
      { queries: [{ id: 'hw', query: { kind: 'auto-hardware', inside: { pick: 1 } } }] }) },
  { name: 'tone: recolor retuned', target: layers.recolor, sameFamily: true,
    reply: repair('paint', [{ ...layers.recolor, source: { op: 'recolor-surface', params: { ...box, red: 30, green: 60, blue: 150 } } }]) },
  { name: 'mark: asset refit', target: layers.logo, sameFamily: true,
    reply: repair('logo', [{ ...layers.logo, source: { asset: 'logo', fit: 'mark', finish: 'print', box } }]) },
  { name: 'mark: asset to replace-logo', target: layers.logo, sameFamily: true,
    reply: repair('logo', [{ ...layers.logo, source: { op: 'replace-logo', params: { corner: 'bottom-right' } } }]) },
  { name: 'background: shadow strength', target: layers.shadow, sameFamily: true,
    reply: repair('shadow', [{ ...layers.shadow, source: { op: 'studio-shadow', params: { light: 'front-left', strength: 0.3 } } }]) },
  { name: 'background: backdrop fill', target: layers.shadow, sameFamily: true,
    reply: repair('shadow', [{ ...layers.shadow, source: { fill: [255, 255, 255] } }]) },
  { name: 'geometry: reframe to upscale', target: 'reframe', sameFamily: true,
    reply: repair('reframe', [], { reframe: { kind: 'upscale', scale: 2, width: 3000, height: 3000 } }) },
  { name: 'geometry: tighter crop', target: 'reframe', sameFamily: true,
    reply: repair('reframe', [], { reframe: { ...crop, margin: 0.1 } }) },
  { name: 'geometry: extension refill', target: layers.extension, sameFamily: true,
    reply: repair('outpaint', [{ ...layers.extension, source: { inpaint: 'lama' } }]) },
  { name: 'unscoped: generative target to inpaint', target: layers.generative, services: true, sameFamily: true,
    reply: repair('gen', [{ ...layers.generative, source: { inpaint: 'lama' } }]) },
  { name: 'cross: tone target replaced by a studio shadow', target: layers.tone, sameFamily: false, reply: repair('tone', [{ ...layers.shadow, id: 'tone' }]) },
  { name: 'cross: removal target replaced by a logo asset', target: layers.inpaint, sameFamily: false, reply: repair('fix', [{ ...layers.logo, id: 'fix' }]) },
];

function context(target: Case['target']): GeneralImageLayerProgramContext {
  const base: LayerProgram = { programId: 'scope', sourceSha256: 'a'.repeat(64), steerEpoch: 0, attempts: [], queries: [],
    intent: [], pre: [], reframe: null, post: [] };
  const program: LayerProgram = target === 'reframe'
    ? { ...base, reframe: crop, intent: [{ id: 'i', say: 'Crop.', layerId: 'reframe' }] }
    : target.where && 'part' in target.where && target.where.part === 'frame-extension'
      ? { ...base, reframe: expand, post: [target], intent: [{ id: 'i', say: 'Extend.', layerId: target.id }] }
      : { ...base, pre: [target], intent: [{ id: 'i', say: 'Edit.', layerId: target.id }] };
  const targetLayerId = target === 'reframe' ? 'reframe' : target.id;
  return { mode: 'repair', scene, refusedRungs: [], currentProgram: program, repair: {
    targetLayerId, triedRungs: [], replayLayerIds: [], frozenLayerIds: program.reframe && target !== 'reframe' && program.post.length ? ['reframe'] : [],
    doubt: { layerId: targetLayerId, primitive: 'seam', about: 'where', box: null, from: 'review', gating: true, note: 'Visible.' },
  } };
}

function request(lp: GeneralImageLayerProgramContext, imageServicesAllowed: boolean): GeneralImageModelRequest {
  return {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'scope', intentEpoch: 0, role: 'planner', goal: 'Clean up the product photo.',
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' },
    shareEvidence: true, planAllowed: false, imageServicesAllowed, maxImageCostMicros: imageServicesAllowed ? 100_000 : 0, maxModelCostMicros: 200_000,
    previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
    requirements: [{ id: 'req-1', text: 'Clean up.', status: 'open' }], remainingInspections: 0, remainingExperiments: 6,
    assets: [{ id: 'source', role: 'source', name: 'Locker', width: 1000, height: 800 }], previews: [], layerProgram: lp,
  };
}

describe('repair family scope replay', () => {
  it('reports the saved model-contract fixtures: none is a LayerProgram repair turn', () => {
    const dir = join(__dirname, '__fixtures__', 'modelContractReplay');
    const saved = readdirSync(dir).filter(name => name.endsWith('.json'))
      .map(name => JSON.parse(readFileSync(join(dir, name), 'utf8')) as { request?: { layerProgram?: { mode?: string } } });
    const repairs = saved.filter(entry => entry.request?.layerProgram?.mode === 'repair').length;
    console.info(`[repair-scope] modelContractReplay fixtures=${saved.length} layerProgramRepair=${repairs}`);
    expect(saved.length).toBeGreaterThan(0);
    expect(repairs).toBe(0);
  });

  it('keeps every admitted same-family repair reply inside the scoped schema', () => {
    const counts: Record<string, { admitted: number; inSchema: number; cross: number }> = {};
    for (const entry of cases) {
      const ctx = context(entry.target);
      const services = entry.services === true;
      const parsed = parseGeneralImageLayerProgramReply(entry.reply);
      expect(parsed, entry.name).not.toBeNull();
      expect(generalImageLayerProgramReplyAllowed(parsed!, ctx, services), entry.name).toBe(entry.sameFamily);
      const family = layerProgramRepairFamilies(ctx)?.join('+') ?? 'unscoped';
      const schema = prepareGeneralImageModelContract(request(ctx, services), true).schema;
      const fits = matchesJsonSchema({ proposal: entry.reply }, schema);
      const tally = counts[family] ??= { admitted: 0, inSchema: 0, cross: 0 };
      if (entry.sameFamily) {
        tally.admitted += 1;
        if (fits) tally.inSchema += 1;
        expect(fits, entry.name).toBe(true);
      } else {
        tally.cross += 1;
        expect(fits, entry.name).toBe(false);
      }
    }
    console.info(`[repair-scope] per family ${JSON.stringify(counts)}`);
    expect(Object.keys(counts).sort()).toEqual(['background', 'geometry', 'mark', 'removal', 'tone', 'unscoped']);
  });

  // tl10-offertrim: the geometry family's extension and reframe repairs get only their own guidance and adjust menu.
  it('names the extension hint on an extension repair and not on a crop repair', () => {
    const hint = 'keep where={part:"frame-extension"}';
    expect(prepareGeneralImageModelContract(request(context(layers.extension), false), true).instructions).toContain(hint);
    expect(prepareGeneralImageModelContract(request(context('reframe'), false), true).instructions).not.toContain(hint);
    // An unscoped repair keeps the whole guidance.
    expect(prepareGeneralImageModelContract(request(context(layers.generative), true), true).instructions).toContain(hint);
  });

  it('declares the five tone adjust ops on a removal repair and every op on a tone repair', () => {
    const declared = (target: Case['target']) => {
      const declarations = prepareGeneralImageModelContract(request(context(target), false), true).declarations!;
      return Object.keys((JSON.parse(declarations.slice(declarations.indexOf('{'))) as { adjustParams: object }).adjustParams);
    };
    expect(declared(layers.inpaint)).toEqual(['exposure', 'brightness-contrast', 'shadows-highlights', 'color-temperature', 'vibrance']);
    expect(declared(layers.tone)).toHaveLength(15);
  });

  it('names the finding strip only when the turn attaches it', () => {
    const ctx = context(layers.inpaint);
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const strip = { assetId: 'repair-finding-before-after-diff4x', role: 'candidate', width: 768, height: 256, dataUrl: png } as const;
    const plain = prepareGeneralImageModelContract(request(ctx, false), true).instructions;
    const withStrip = prepareGeneralImageModelContract({ ...request(ctx, false), previews: [strip] } as GeneralImageModelRequest, true).instructions;
    expect(plain).not.toContain('repair-finding-before-after-diff4x');
    expect(withStrip).toContain('Preview repair-finding-before-after-diff4x crops the finding box as BEFORE | AFTER | 4x DIFF');
  });
});
