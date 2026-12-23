import { expect, it } from 'vitest';
import { askSetRanOnDevice } from './askSetProgress';

it('says a set ran on this device only while nothing of it can have gone to the image engine', () => {
  type Set = Parameters<typeof askSetRanOnDevice>[0];
  const intent = { engineStepWords: null } as NonNullable<Set['intent']>;
  const tile = { status: 'ready' } as Set['tiles'][number];
  const local: Set = { intent, engineStarted: false, engineRunning: false, engineSpend: null, engineSpendUnavailable: false, tiles: [tile] };
  expect(askSetRanOnDevice(local)).toBe(true);
  const sent: Partial<Set>[] = [
    { intent: null }, { intent: { ...intent, engineStepWords: 'remove the logo' } }, { engineStarted: true }, { engineRunning: true }, { engineSpendUnavailable: true },
    { tiles: [tile, { ...tile, status: 'needs-engine' }] }, { tiles: [{ ...tile, engineDraft: true }] }, { tiles: [{ ...tile, engineTaskOpen: true }] },
  ];
  for (const change of sent) expect(askSetRanOnDevice({ ...local, ...change })).toBe(false);
});
