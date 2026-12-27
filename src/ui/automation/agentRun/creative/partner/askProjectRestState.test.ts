import { describe, expect, it } from 'vitest';
import type { CatalogueStageInputs } from '@/ui/projects/catalogue-flow/catalogueStage';
import { askProjectRestState } from './askProjectRestState';

const base: CatalogueStageInputs = {
  photoCount: 30,
  importing: null,
  importResult: null,
  exportRun: null,
  waiting: null,
  secondaryWaiting: null,
  cullWaiting: null,
  keptCount: 11,
  exportCount: 30,
  delivery: { when: 'Just now', summary: 'ZIP sent to Downloads · 11 photos', changed: 19, untouched: 19 },
  canChooseLook: true,
};

describe('askProjectRestState: untouched todo photos after export', () => {
  it('withholds primary Export and shows Show Them with the still-to-do line when every remaining photo is untouched', () => {
    const state = askProjectRestState({ band: base });
    expect(state.sentence).toBe('19 photos still to do');
    expect(state.steps).toEqual([
      { kind: 'show-todo', label: 'Show Them', count: 19, primary: false },
      { kind: 'change-look', label: 'Looks…', primary: false },
    ]);
  });

  it('keeps Export N changed as the primary step when some changed photos are ready beside untouched ones', () => {
    const state = askProjectRestState({
      band: { ...base, delivery: { when: 'Just now', summary: 'ZIP sent to Downloads · 11 photos', changed: 29, untouched: 26 } },
    });
    expect(state.steps[0]).toEqual({ kind: 'export-changed', label: 'Export 3 changed', count: 3, primary: true });
  });
});
