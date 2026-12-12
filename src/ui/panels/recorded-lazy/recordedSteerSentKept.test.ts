// rec-polish fix round 1: only kept, understood rules are sent (a removed chip inside a multi-chip phrase, and a
// phrase past the 16-rule cap, stay on the device).
import { expect, it } from 'vitest';

import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import { packRecordedCompileRequestV1, recordedCompilePromptV1 } from '@/lib/automation/recorded/recordedContextPacket';

import { recordedSteerSentTextV1, recordedSteerViewV1 } from './recordedSheetModel';

function steps() {
  const p = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!p.ok) throw new Error('fixture');
  return p.automation.steps;
}

it('a removed chip is not sent when its phrase also carries a kept chip', async () => {
  const text = 'Skip photos with people, never make them bigger';
  const all = recordedSteerViewV1(text, steps(), new Set());
  const removedKey = all.chips.find((c) => c.constraint.kind === 'hold-if')!.key;
  const kept = recordedSteerViewV1(text, steps(), new Set([removedKey]));
  const sent = recordedSteerSentTextV1(text, steps(), kept.constraints);
  const packed = await packRecordedCompileRequestV1(steps(), new Map(), { steer: sent, image: null });
  if (!packed.ok) throw new Error('pack');
  expect(recordedCompilePromptV1(packed.packet)).not.toMatch(/hold-if/u);
});

it('a phrase past the 16-rule cap (no chip, not listed) is not sent', () => {
  const text = 'Skip men. '.repeat(16) + 'Skip kids at 12 Elm Street';
  const view = recordedSteerViewV1(text, steps(), new Set());
  expect(recordedSteerSentTextV1(text, steps(), view.constraints)).not.toMatch(/Elm Street/u);
});
