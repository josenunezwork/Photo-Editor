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
  expect(HOST).toContain('({ onLiveTurn: setEngineLiveTurn, composerHoldsWords }), [composerHoldsWords]');
  expect(HOST).toContain('engineTurn={generalImageOpen && engineLiveTurn ? { live: null, onStop: engineLiveTurn.stop } : null}');
  expect(HOST).toContain('taskWorkspaceActive={generalImageOpen}');
  expect(PANEL).toContain('inThread={inThread} composerHoldsWords={threadSeat?.composerHoldsWords ?? false} />');
  // The live turn is handed over once per run, not again each time the box gains or loses a word.
  expect(PANEL).toContain('}, [onLiveTurn, runLive]);');
});
