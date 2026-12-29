import { expect, it } from 'vitest';
import { askSetRanOnDevice, isAskSetSettled } from './askSetProgress';
import { judgeAskSet, type AskScopeFacts, type AskSetBinding } from './scope/askSetScope';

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

it('treats a set as settled only when kept tiles exist and no drafts, errors or product choices remain', () => {
  type SettledInput = Parameters<typeof isAskSetSettled>[0];
  type Tile = SettledInput['tiles'][number];
  const kept: Tile = { status: 'kept', afterUrl: 'blob:1', skipped: false, isReferenceSource: false, subjectReview: null, checked: false, busyAction: null, matteConfidence: 'none' };
  const base: SettledInput = {
    open: true, preparing: false, keepingAll: false, undoingAll: false, engineRunning: false, engineRepliesRunning: 0,
    hasSample: false, hasPendingReference: false, tiles: [kept],
  };
  expect(isAskSetSettled(base)).toBe(true);
  // Photos that wait for an engine this build does not have: nothing to keep, so an opened photo is not hidden behind them.
  const waiting = { ...base, tiles: [{ ...kept, status: 'needs-engine', afterUrl: null } as Tile] };
  expect([isAskSetSettled(waiting), isAskSetSettled({ ...waiting, noEngine: true }), isAskSetSettled({ ...waiting, noEngine: true, tiles: [...waiting.tiles, { ...kept, status: 'ready' }] })]).toEqual([false, true, false]);
  const unsettled: Partial<SettledInput>[] = [
    { open: false }, { preparing: true }, { keepingAll: true }, { undoingAll: true }, { engineRunning: true },
    { engineRepliesRunning: 1 }, { hasSample: true }, { hasPendingReference: true },
    { tiles: [kept, { ...kept, status: 'ready' }] },
    { tiles: [kept, { ...kept, status: 'error' }] },
    { tiles: [kept, { ...kept, status: 'ready', subjectReview: 'choose-product' }] },
    { tiles: [kept, { ...kept, status: 'ready', subjectReview: 'scene-photo' }] },
    { tiles: [{ ...kept, busyAction: 'keeping' }] },
  ];
  for (const change of unsettled) expect(isAskSetSettled({ ...base, ...change })).toBe(false);
});

it('retires a settled project set when leaving the project page or its original photo for another photo, not on the photo it settled beside', () => {
  const binding: AskSetBinding = { kind: 'project', projectId: 'p', origin: 'hub', via: 'typed' };
  const photoFacts = (documentId: string, setSettledAt: AskScopeFacts['setSettledAt']): AskScopeFacts => ({
    hubOpen: false, hubPageProjectId: null, hubRememberedProjectId: 'p',
    shown: { kind: 'photo', documentId, projectId: 'p' }, seatedProjectId: null,
    transient: false, settled: null, setSettledAt, liveProjectIds: new Set(['p']),
  });
  expect(judgeAskSet(binding, photoFacts('doc-1', { kind: 'hub' }))).toEqual({ action: 'close', reason: 'settled-photo' });
  expect(judgeAskSet(binding, photoFacts('doc-1', { kind: 'photo', documentId: 'doc-1' }))).toEqual({ action: 'keep', reason: 'photo-of-project' });
  expect(judgeAskSet(binding, photoFacts('doc-2', { kind: 'photo', documentId: 'doc-1' }))).toEqual({ action: 'close', reason: 'settled-photo' });
});
