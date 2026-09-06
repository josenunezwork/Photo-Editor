import { describe, expect, it } from 'vitest';
import { parseCreativeMemoryEventV1, parseCreativeProjectExampleV1, transitionCreativeMemoryEventV1 } from './memoryEvents';
import type { CreativeMemoryEventV1, CreativeProjectExampleV1 } from './creativeSessionTypes';

const example: CreativeProjectExampleV1 = { version: 'creative-project-example-v1', id: 'example', projectId: 'project', assignmentId: 'assignment', sourceDigest: 'a'.repeat(64), sourceGeneration: 1, candidateId: 'candidate', treatment: { templateId: 'temperature-v1', temperaturePermille: 180 }, previewDigest: 'b'.repeat(64), createdAt: 1 };
const event: CreativeMemoryEventV1 = { version: 'creative-memory-event-v1', eventId: 'event', exampleId: 'example', settlementId: 'settlement', comparedProperty: 'temperature', verdict: 'support', sourceDigest: 'c'.repeat(64), createdAt: 1 };

describe('strict creative memory records', () => {
  it('accepts canonical records and Assignment detachment without introducing authority', () => {
    expect(parseCreativeProjectExampleV1(example)).toEqual(example);
    expect(parseCreativeProjectExampleV1({ ...example, assignmentId: null })?.assignmentId).toBeNull();
    expect(parseCreativeMemoryEventV1(event)).toEqual(event);
  });
  it('refuses hidden, extra, executable and invalid bounded fields', () => {
    expect(parseCreativeProjectExampleV1({ ...example, grant: 'saved' })).toBeNull();
    expect(parseCreativeProjectExampleV1({ ...example, treatment: { templateId: 'temperature-v1', temperaturePermille: 1001 } })).toBeNull();
    expect(parseCreativeProjectExampleV1({ ...example, sourceDigest: 'not-a-digest' })).toBeNull();
    expect(parseCreativeProjectExampleV1({ ...example, createdAt: -1 })).toBeNull();
    expect(parseCreativeMemoryEventV1({ ...event, goal: 'private' })).toBeNull();
    expect(parseCreativeMemoryEventV1({ ...event, verdict: 'hovered' })).toBeNull();
    const accessor = { ...event };
    Object.defineProperty(accessor, 'verdict', { enumerable: true, get: () => { throw new Error('must not execute'); } });
    expect(parseCreativeMemoryEventV1(accessor)).toBeNull();
  });
  it('makes repeated settlement idempotent and revocation terminal', () => {
    expect(transitionCreativeMemoryEventV1(event, { ...event })).toEqual(event);
    const revoked = { ...event, verdict: 'revoked' as const };
    expect(transitionCreativeMemoryEventV1(event, revoked)).toEqual(revoked);
    expect(transitionCreativeMemoryEventV1(revoked, event)).toBeNull();
    expect(transitionCreativeMemoryEventV1(event, { ...event, verdict: 'contradiction' })).toBeNull();
    expect(transitionCreativeMemoryEventV1(event, { ...event, exampleId: 'other', verdict: 'revoked' })).toBeNull();
  });
});
