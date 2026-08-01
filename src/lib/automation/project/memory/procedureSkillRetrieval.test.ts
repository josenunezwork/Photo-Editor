import { describe, expect, it } from 'vitest';
import { createProcedureSkillVersionV1 } from './types';
import { suggestProcedureSkillParameterSlotsV1 } from './procedureSkillInstantiation';
import { procedureSkillProviderSummaryV1, rankProcedureSkillsForGoalV1 } from './procedureSkillRetrieval';

function procedure(title: string) { return { version: 'agent-procedure-v3', title, policy: { review: 'after-every-mutation', assertionFailure: 'stop-for-review' }, roles: [{ key: 'subject', label: 'Subject', accepts: ['raster'] }], targetSets: [], body: [{ kind: 'call', id: 'polish', title, tool: 'gimpshop.set_layer_properties', target: { kind: 'role', role: 'subject' }, args: { opacityBps: 6000 } }] }; }
async function skill(skillId: string, version: number, title: string) { const source = procedure(title); return createProcedureSkillVersionV1({ skillId, version, createdAt: version, procedure: source, parameters: suggestProcedureSkillParameterSlotsV1(source as never) }, version); }

describe('Procedure skill retrieval', () => {
  it('verifies rows, selects newest versions, and ranks deterministically without provider names', async () => {
    const old = await skill('product-polish', 1, 'Old product polish'); const current = await skill('product-polish', 2, 'Product polish'); const portrait = await skill('portrait-polish', 1, 'Portrait polish');
    const result = await rankProcedureSkillsForGoalV1('polish product', [portrait, old, current, { evil: true }]);
    expect(result.map((item) => [item.skill.skillId, item.skill.version])).toEqual([['product-polish', 2], ['portrait-polish', 1]]);
    expect(JSON.stringify(result[0]!.summary)).not.toMatch(/product|polish|title|skillId|digest|nodeId/i);
  });
  it('projects only closed structure and typed ordinal scalar slots', async () => {
    const saved = await skill('product-polish', 1, 'Product polish'); if (!saved) throw new Error('missing skill');
    expect(procedureSkillProviderSummaryV1(saved)).toEqual(expect.objectContaining({ operationClasses: ['set-layer-properties'], roleCount: 1, parameters: [{ ref: 'p1', type: 'basis-points', value: 6000 }] }));
  });
});
