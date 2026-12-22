import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const PANEL = read('src/ui/automation/agentRun/generalImage/GeneralImageTaskPanel.tsx');
const HOST = read('src/ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.tsx');
const ASK = read('src/ui/automation/agentRun/creative/partner/AskExperience.tsx');

// One Stop in Ask's column for an engine turn: the send seat, or the rail's while Ask's box holds words. The seat turns
// back into Send on `draft.text.trim()`; the host hands the rail the same test, so the two never both show or both hide.
it('hands the rail the same "box holds words" test that turns the send seat back into Send', () => {
  expect(ASK).toContain('props.engineTurn ? taskWorkspaceActive && draft.text.trim() ? null : props.engineTurn.onStop');
  expect(HOST).toContain('const composerHoldsWords = draft.text.trim().length > 0;');
  expect(HOST).toContain('({ onLiveTurn: setEngineLiveTurn, onStartShown: setEngineStartShown, onPausedTurn: setEnginePausedTurn, onDiscardWaiting: setEngineDiscardWaiting, composerHoldsWords, columnShown: engineColumnShown }), [composerHoldsWords, engineColumnShown]');
  expect(HOST).toContain('engineTurn={generalImageOpen && engineLiveTurn ? { live: engineLiveTurn.live ?? null, onStop: engineLiveTurn.stop } : null}');
  expect(HOST).toContain('taskWorkspaceActive={generalImageOpen}');
  expect(PANEL).toContain('const composerHoldsWords = threadSeat?.composerHoldsWords ?? false;');
  expect(PANEL).toContain('inThread={inThread} composerHoldsWords={composerHoldsWords} />');
  // In the thread a live run's rail is the live row, which carries the rail's Stop under the same words test.
  expect(PANEL).toContain('onStop: generalImageProgressStopShown(current) && composerHoldsWords ? () => liveTurnRef.current?.stop() : undefined');
  // The live turn is handed over once per run, not again each time the box gains or loses a word.
  expect(PANEL).toContain('}, [onLiveTurn, runLive, liveLineSource]);');
});

// The closed row says what the running request is doing, from the request alone: the row is not re-rendered often
// enough to retire a 1.5 s event sentence on time, and Ask's chunk must not import the image task's sentence module.
it('hands Ask’s live row the running request’s sentence', () => {
  expect(PANEL).toContain('doing: generalImageRequestSentence(current),');
  expect(read('src/ui/automation/agentRun/creative/partner/AskEngineLiveLine.tsx')).not.toContain('generalImageLiveLine\'');
});
