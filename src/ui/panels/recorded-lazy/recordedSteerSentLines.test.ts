// rec-polish fix round 2: the sent steering text is built only from the kept chips' own wording, so no raw text
// the sheet shows as "Not understood — ignored" can ride along, whatever separates it (line break, CRLF, tab,
// comma, semicolon, "and"), and "Show the exact text" equals what is sent.
import { describe, expect, it } from 'vitest';

import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import { packRecordedCompileRequestV1, recordedCompilePromptV1 } from '@/lib/automation/recorded/recordedContextPacket';
import { RECORDED_AUTOMATION_LIMITS } from '@/lib/automation/recorded/recordedAutomationTypes';

import { recordedAutomationFromDraftV1, recordedSteerSentTextV1, recordedSteerViewV1 } from './recordedSheetModel';

function base() {
  const p = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!p.ok) throw new Error('fixture');
  return p.automation;
}

// Same wiring as RecordedAutomationSheet (view -> draft -> automation) then RecordedAskModelCard (automation -> sent).
function sentFor(steerText: string, removedKinds: readonly string[] = []) {
  const a = base();
  const all = recordedSteerViewV1(steerText, a.steps, new Set());
  const removed = new Set(all.chips.filter((c) => removedKinds.includes(c.constraint.kind)).map((c) => c.key));
  const view = recordedSteerViewV1(steerText, a.steps, removed);
  const auto = recordedAutomationFromDraftV1({ ...a, steerText, constraints: view.constraints, steps: a.steps });
  return { view, auto, sent: recordedSteerSentTextV1(auto.steer?.text ?? '', auto.steps, auto.constraints) };
}

async function prompt(steerText: string, removedKinds: readonly string[] = []) {
  const { auto, sent } = sentFor(steerText, removedKinds);
  const packed = await packRecordedCompileRequestV1(auto.steps, new Map(), { steer: sent, image: null });
  if (!packed.ok) throw new Error('pack');
  return recordedCompilePromptV1(packed.packet);
}

const SECRET = 'Boost colour for the Smith family at 12 Elm Street';

it('a line shown as Not understood is not sent when the next line is a kept chip', async () => {
  const { view } = sentFor(SECRET + '\nSkip photos with people');
  expect(view.unmapped).toEqual([SECRET]);
  expect(view.chips).toHaveLength(1);
  expect(await prompt(SECRET + '\nSkip photos with people')).not.toMatch(/Elm Street/u);
});

describe('no raw text rides along with a kept chip, whatever the separator', () => {
  for (const [name, sep] of [
    ['CRLF', '\r\n'],
    ['tab', '\t'],
    ['comma', ', '],
    ['semicolon', '; '],
    ['and', ' and '],
    ['full stop', '. '],
    ['double dot', '.. '],
  ] as const) {
    it(name, async () => {
      const text = SECRET + sep + 'skip photos with people';
      const { sent } = sentFor(text);
      expect(sent).not.toMatch(/Elm|Smith|12/u);
      expect(await prompt(text)).not.toMatch(/Elm|Smith/u);
    });
  }
});

it('sends each kept chip once in its own wording, and nothing when every chip is removed', () => {
  const { view, sent } = sentFor('Skip photos with people. skip people\nNever make them bigger');
  expect(sent).toBe(view.chips.map((chip) => chip.label + '.').join(' '));
  expect(sentFor('Skip photos with people', ['hold-if']).sent).toBe('');
  expect(sentFor(SECRET).sent).toBe('');
});

it('more than 16 rules: only the sheet’s chips are sent, within the steering length limit', async () => {
  const text = Array.from({ length: 20 }, (_, i) => 'Skip men ' + i.toString()).join('\n') + '\nNever make photos bigger\n' + SECRET;
  const { view, sent } = sentFor(text);
  expect(view.constraints.length).toBeLessThanOrEqual(RECORDED_AUTOMATION_LIMITS.maxConstraints);
  expect(sent.length).toBeLessThanOrEqual(RECORDED_AUTOMATION_LIMITS.maxSteerChars);
  expect(sent).not.toMatch(/Elm|men \d/u);
  expect(await prompt(text)).not.toMatch(/Elm Street/u);
});
