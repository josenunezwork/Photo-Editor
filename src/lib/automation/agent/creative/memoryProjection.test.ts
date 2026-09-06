import { describe, expect, it } from 'vitest';
import { projectCreativeMemoryV1 } from './memoryProjection';
import type { CreativeMemoryEventV1, CreativeProjectExampleV1 } from './creativeSessionTypes';

const example: CreativeProjectExampleV1 = { version: 'creative-project-example-v1', id: 'example', projectId: 'project', assignmentId: 'assignment', sourceDigest: 'a'.repeat(64), sourceGeneration: 1, candidateId: 'candidate', treatment: { templateId: 'temperature-v1', temperaturePermille: 180 }, previewDigest: 'b'.repeat(64), createdAt: 1 };
function event(id: string, source = 'c', verdict: CreativeMemoryEventV1['verdict'] = 'support'): CreativeMemoryEventV1 {
  return { version: 'creative-memory-event-v1', eventId: id, exampleId: 'example', settlementId: id, comparedProperty: 'temperature', verdict, sourceDigest: source.repeat(64), createdAt: 1 };
}

describe('visible project evidence projection', () => {
  it('counts distinct compared photographs, not repeated variants or the exemplar source', () => {
    expect(projectCreativeMemoryV1('project', [example], [event('one'), event('two'), event('three', 'd')])).toEqual({ property: 'temperature', supportingSources: 2, contradictingSources: 0, exampleIds: ['example'] });
  });
  it('keeps contradictions visible and does not count one photo as independent support too', () => {
    expect(projectCreativeMemoryV1('project', [example], [event('one'), event('two', 'c', 'contradiction')])).toMatchObject({ supportingSources: 0, contradictingSources: 1 });
  });
  it('honors revocation regardless of input order and drops deleted/unselected examples', () => {
    const kept = event('one');
    const revoked = { ...kept, verdict: 'revoked' as const };
    for (const events of [[kept, revoked], [revoked, kept]]) expect(projectCreativeMemoryV1('project', [example], events)).toMatchObject({ supportingSources: 0, exampleIds: [] });
    expect(projectCreativeMemoryV1('project', [], [kept])).toMatchObject({ supportingSources: 0, exampleIds: [] });
  });
  it('refuses cross-project, corrupt and contradictory settlement identity', () => {
    expect(projectCreativeMemoryV1('other', [example], [event('one')])).toBeNull();
    expect(projectCreativeMemoryV1('project', [example], [{ ...event('one'), createdAt: NaN }])).toBeNull();
    expect(projectCreativeMemoryV1('project', [example], [event('one'), { ...event('one'), sourceDigest: 'd'.repeat(64) }])).toBeNull();
    expect(projectCreativeMemoryV1('project', [{ ...example, treatment: { templateId: 'exposure-v1', exposureMilliEv: 200 } }], [event('one')])).toBeNull();
  });
});
