import { readSubjectBackgroundRequest } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { describe, expect, it } from 'vitest';
import { ASK_COPY, ASK_ENGINE_STARTERS, ASK_IMAGE_STARTERS, ASK_MORE_MOODS, ASK_STARTERS, ASK_SUBJECT_STARTERS, ASK_TREATMENT_COPY } from './askCopy';
import { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';

/**
 * The first-run body promises what Ask can change. `ASK_TREATMENT_COPY` is keyed by the runtime's
 * own operation union, so `tsc` already fences the set of treatments; this fences the sentence
 * built from it, which a hand-written list would otherwise outlive.
 */
describe('Ask first-run copy policy', () => {
  it('names every treatment the runtime can apply in the empty-conversation body', () => {
    const named = Object.values(ASK_TREATMENT_COPY);
    expect(named.length).toBeGreaterThan(0);
    for (const treatment of named) expect(ASK_COPY.conversationEmptyBody).toContain(treatment);
  });

  it('keeps each starter short, distinct and unable to exceed the brief limit', () => {
    expect(new Set(ASK_STARTERS.map(starter => starter.id)).size).toBe(ASK_STARTERS.length);
    expect(new Set(ASK_STARTERS.map(starter => starter.label)).size).toBe(ASK_STARTERS.length);
    for (const starter of [...ASK_STARTERS, ...ASK_MORE_MOODS]) {
      expect(starter.label.length).toBeLessThanOrEqual(20);
      expect(starter.text.trim().length).toBeGreaterThan(0);
      expect(starter.text.length).toBeLessThan(200);
    }
  });

  it('keeps the engine and image-service starters short and distinct from each other and the on-device ones', () => {
    const all = [...ASK_STARTERS, ...ASK_SUBJECT_STARTERS, ...ASK_ENGINE_STARTERS, ...ASK_IMAGE_STARTERS];
    expect(new Set(all.map(starter => starter.id)).size).toBe(all.length);
    expect(new Set(all.map(starter => starter.label)).size).toBe(all.length);
    for (const starter of [...ASK_ENGINE_STARTERS, ...ASK_IMAGE_STARTERS]) {
      expect(starter.label.length).toBeLessThanOrEqual(20);
      expect(starter.text.trim().length).toBeGreaterThan(0);
      expect(starter.text.length).toBeLessThan(200);
    }
    // An image starter leaves the cursor where the person finishes the sentence.
    for (const starter of ASK_IMAGE_STARTERS) expect(starter.text.endsWith(' ')).toBe(true);
    expect(ASK_IMAGE_STARTERS.map(starter => starter.label)).toEqual(['Place in a Scene…', 'Remove…']);
  });

  it('offers only on-device starters the on-device interpreter fully serves', () => {
    for (const starter of [...ASK_STARTERS, ...ASK_MORE_MOODS]) {
      const result = interpretCreativeAssignmentLocallyV1({ attempt: creativeAssignmentAttemptFixtureV1(), brief: { ...creativeAssignmentBriefFixtureV1(), originalText: starter.text, clauses: [] },
        graph: { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null }, currentDraft: null, scope: { kind: 'whole-photo' }, text: starter.text, photoStatistics: analysePhotoStatistics(new Uint8Array([40, 40, 40, 255])) });
      expect(result.code, starter.text).toBe('interpreted');
      if (result.code !== 'interpreted') continue;
      expect(result.graph.operations.length, starter.text).toBeGreaterThan(0);
      expect(result.brief.clauses.every(clause => clause.support === 'executable'), starter.text).toBe(true);
    }
    // The engine's starters are a separate list and share no id with them.
    expect(ASK_ENGINE_STARTERS.some(starter => ASK_STARTERS.some(quick => quick.id === starter.id))).toBe(false);
  });
});

it('offers subject starter wording understood locally, without provider interpretation', () => {
  for (const starter of ASK_SUBJECT_STARTERS) {
    expect(readSubjectBackgroundRequest(starter.text, 'local')).not.toBeNull();
    expect(readSubjectBackgroundRequest(starter.text, 'model')).toBeNull();
  }
});
