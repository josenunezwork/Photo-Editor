import { describe, expect, it } from 'vitest';
import { parsePhotoTriageRequest } from '@/lib/library/photoTriageRequest';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { askLimitQuestion } from './askLimitQuestion';
import { readAskJobs } from './askRequestParts';
import { askRefusalStartersFor, askUnclearWish } from './askExperienceHelpers';
import { readCreativeAssignmentCompoundStepsV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';

describe('a stranger’s message', () => {
  it('leads on from the question about a part that must stay', () => {
    const { answers } = askLimitQuestion('remove the logo and brighten it, but keep the text', 'keep the text', false);
    expect(answers).toHaveLength(1);
    expect(readCreativeAssignmentCompoundStepsV1(answers[0]!.words)).toEqual({ steps: ['remove the logo', 'brighten it'], unboundProtection: null });
  });

  it('is no order to choose among photos when one photo should look its best', () => {
    expect(parsePhotoTriageRequest('Can you make this photo look the best possible? It is the only photo I have of him.')).toBeNull();
    expect(parsePhotoTriageRequest('find the best photos')).toMatchObject({ kind: 'best' });
    expect(parsePhotoTriageRequest('best 5 shots')).toMatchObject({ kind: 'best', count: 5 });
  });

  it('gets no button for the story it tells', () => {
    const clouds = { id: 'c', title: 'Clouds', group: 'Filter', keywords: '', enabled: true, run: () => undefined } as PaletteCommand;
    const everything = () => [clouds];
    expect(readAskJobs('We flew above the clouds, my first time. The rulers of the school want it, for Monday.', everything, () => true)).toBeNull();
  });

  it('is asked about its first wish, and a color to keep offers no colors', () => {
    expect(askUnclearWish(null, 'make the wood warmer. it was shot at night')?.wish).toBe('make the wood warmer');
    expect(askUnclearWish(null, 'make the wood warmer')).toBeNull();
    expect(askRefusalStartersFor('put the bag on a table. keep the navy color the same')).toEqual([]);
    expect(askRefusalStartersFor('it looks so cold. put it on a table').map(({ label }) => label)).toEqual(['Warmer']);
  });
});
