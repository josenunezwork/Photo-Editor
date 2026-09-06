import { describe, expect, it, vi } from 'vitest';
import { createCreativeMemorySelectionV1 } from './memoryResources';
import type { CreativeProjectExampleV1 } from './creativeSessionTypes';

const example: CreativeProjectExampleV1 = { version: 'creative-project-example-v1', id: 'example', projectId: 'project', assignmentId: null, sourceDigest: 'a'.repeat(64), sourceGeneration: 1, candidateId: 'candidate', treatment: { templateId: 'temperature-v1', temperaturePermille: 180 }, previewDigest: 'b'.repeat(64), createdAt: 1 };

describe('selected memory resource lifecycle', () => {
  it('invalidates an in-flight projection when an example is removed', () => {
    const release = vi.fn();
    const owner = createCreativeMemorySelectionV1(release);
    expect(owner.select('project', [example])).toBe(true);
    const before = owner.generation();
    owner.remove('example');
    expect(owner.project([], before)).toBeNull();
    expect(release).toHaveBeenCalledExactlyOnceWith('example');
    owner.clear();
    expect(release).toHaveBeenCalledOnce();
  });
  it('retains resources for unchanged selection but releases on project switch', () => {
    const release = vi.fn();
    const owner = createCreativeMemorySelectionV1(release);
    owner.select('project', [example]); owner.select('project', [example]);
    expect(release).not.toHaveBeenCalled();
    expect(owner.select('other', [example])).toBe(false);
    owner.select('other', []);
    expect(release).toHaveBeenCalledExactlyOnceWith('example');
  });
});
