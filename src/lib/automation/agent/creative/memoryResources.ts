import { parseCreativeProjectExampleV1 } from './memoryEvents';
import { projectCreativeMemoryV1 } from './memoryProjection';
import type { CreativeMemoryEventV1, CreativeProjectExampleV1 } from './creativeSessionTypes';

/** Session selection of durable examples; generation fences late reads/deletes. */
export function createCreativeMemorySelectionV1(releaseExample: (id: string) => void) {
  let generation = 0;
  let projectId: string | null = null;
  let selected: readonly CreativeProjectExampleV1[] = Object.freeze([]);
  const clear = () => {
    generation += 1;
    const previous = selected;
    selected = Object.freeze([]);
    projectId = null;
    for (const example of previous) releaseExample(example.id);
  };
  return Object.freeze({
    clear,
    generation: () => generation,
    select(project: string, examples: readonly CreativeProjectExampleV1[]): boolean {
      const parsed = examples.map(parseCreativeProjectExampleV1);
      if (parsed.length > 3 || parsed.some((example) => example === null || example.projectId !== project)
        || new Set(parsed.map((example) => example?.id)).size !== parsed.length) return false;
      generation += 1;
      const retained = new Set(parsed.filter((example) => example !== null).map((example) => example.id));
      const removed = selected.filter((example) => projectId !== project || !retained.has(example.id));
      projectId = project;
      selected = Object.freeze(parsed.filter((example): example is CreativeProjectExampleV1 => example !== null));
      for (const example of removed) releaseExample(example.id);
      return true;
    },
    remove(id: string) {
      if (!selected.some((example) => example.id === id)) return;
      generation += 1;
      selected = Object.freeze(selected.filter((example) => example.id !== id));
      releaseExample(id);
    },
    project(events: readonly CreativeMemoryEventV1[], expectedGeneration: number) {
      if (expectedGeneration !== generation || projectId === null) return null;
      return projectCreativeMemoryV1(projectId, selected, events);
    },
  });
}
