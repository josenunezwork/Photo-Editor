import { expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentRegionFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentGraphV1 } from './assignmentTypes';
import { creativeAssignmentFieldChangesV1, creativeAssignmentGraphsLookAlikeV1, interpretCreativeAssignmentLocallyV1 } from './intentCompiler';
import { issueSubjectBackgroundCapabilityV1 } from './regions/subjectBackgroundCapability';
import { interpretSubjectBackgroundRequestV1 } from './regions/subjectBackgroundRequest';
import { relocateDraftOperationsToScopeV1 } from './regions/draftScopeFollowUp';

const fixture = creativeAssignmentAttemptFixtureV1();
const source = { ...fixture.source, width: 400, height: 300 };
const baseRegion = {
  ...creativeAssignmentRegionFixtureV1(), source, width: source.width, height: source.height,
  maskDigest: 'a8:400x300:120000:1:2', provenance: 'local-match' as const,
};
const left = { ...structuredClone(baseRegion), regionId: 'left', acceptanceId: 'left-acceptance', maskDigest: 'a8:400x300:120000:1:3' };
const base: CreativeAssignmentGraphV1 = {
  version: 'creative-assignment-graph-v1', sourceDigest: source.sourceDigest, operations: [], regions: [], protection: null,
};
const scoped = { kind: 'region' as const, regionId: baseRegion.regionId };
const whole = { kind: 'whole-photo' as const };
const rows = [
  { name: 'exposure', words: 'brighten it', field: 'exposureMilliEv', less: 292, more: 525 },
  { name: 'warmth', words: 'warmer', field: 'temperaturePermille', less: 400, more: 720 },
  { name: 'shadows and highlights', words: 'lift shadows and recover highlights', field: 'shadowsPermille', less: 292, more: 525 },
  { name: 'recolour with an excluded area', words: 'turn the blues teal', field: 'bluesHuePermille', less: -142, more: -255, marked: true },
  { name: 'background darken', words: 'darken the background', field: 'exposureMilliEv', less: -292, more: -525, background: true },
  { name: 'white background', words: 'make the background pure white', field: 'opacityPermille', less: 833, more: 1000, background: true },
  { name: 'crop', words: 'crop to square', field: 'leftPixels', geometry: true },
  { name: 'straighten', words: 'straighten it', field: 'angleMillidegrees', geometry: true },
] as const;

for (const row of rows) {
  for (const words of ['a bit less', 'more', 'undo that', 'only the left side', 'warmer'] as const) {
    it(`${row.name} → ${words}`, () => {
      const attempt = { ...fixture, source };
      const marked = { ...baseRegion, provenance: 'drawn' as const };
      const before = 'marked' in row ? { ...base, regions: [marked] } : base;
      const brief = { ...creativeAssignmentBriefFixtureV1(), originalText: row.words, clauses: [] };
      const capability = issueSubjectBackgroundCapabilityV1(attempt, ['marked' in row ? marked : baseRegion, left])!;
      const initial = {
        attempt, brief, graph: before, currentDraft: null, scope: 'marked' in row ? scoped : whole,
        text: row.words, straightenProposal: { confident: true, angleMillidegrees: 2000 }, subjectBackgroundCapability: capability, hasMarkedTarget: 'marked' in row,
      };
      const first = 'background' in row
        ? interpretSubjectBackgroundRequestV1(initial, [{ target: 'background', region: baseRegion }])
        : interpretCreativeAssignmentLocallyV1(initial);
      if (first.code !== 'interpreted' || !first.graph.operations.length) throw new Error(`No first draft for ${row.words}: ${JSON.stringify(first)}`);
      const step = { before: base, after: first.graph };
      const request = {
        ...initial, scope: whole, text: words,
        attempt: { ...attempt, intentRevision: 2 }, brief: { ...first.brief, intentRevision: 2 }, graph: first.graph,
        conversation: { lastChange: { ...step, wordings: [row.words] }, lastStep: step, baselineGraph: base },
      };
      const next = words === 'only the left side'
        ? relocateDraftOperationsToScopeV1({ request, baselineGraph: base, target: 'left', region: left, subjectBackgroundCapability: capability })
        : interpretCreativeAssignmentLocallyV1(request);
      expect(next?.code).toBe('interpreted');
      if (next?.code !== 'interpreted') return;
      if (words === 'undo that') {
        expect(creativeAssignmentGraphsLookAlikeV1(next.graph, base)).toBe(true);
      } else if (words === 'warmer') {
        // An unnamed area continues a single-area draft. Geometry is whole-photo by definition.
        const scope = row.name === 'white background' ? whole : first.graph.operations[0]!.scope;
        expect(next.graph.operations).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'temperature', scope })]));
      } else if (words === 'only the left side') {
        if ('geometry' in row) expect(next.graph).toEqual(first.graph);
        else expect(next.graph.operations).toEqual([expect.objectContaining({ kind: first.graph.operations[0]!.kind, scope: { kind: 'region', regionId: left.regionId } })]);
      } else if ('geometry' in row) {
        expect(creativeAssignmentFieldChangesV1(first.graph, next.graph).length).toBeGreaterThan(0);
      } else {
        expect(next.graph.operations).toEqual(expect.arrayContaining([expect.objectContaining({
          kind: first.graph.operations[0]!.kind, scope: first.graph.operations[0]!.scope,
          [row.field]: words === 'more' ? row.more : row.less,
        })]));
      }
    });
  }
}
