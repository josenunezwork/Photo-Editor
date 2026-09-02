import { describe, expect, it } from 'vitest';

import {
  AGENT_BRIEF_GOAL_CHAR_CAP,
  AGENT_BRIEF_ID_PATTERN,
  AGENT_BRIEF_LIST_VERSION,
  AGENT_BRIEF_SCHEMA_VERSION,
  MAX_AGENT_BRIEF_ATTACHMENTS,
  MAX_AGENT_BRIEF_REGIONS,
  parseAgentBriefListTextV1,
  parseAgentBriefV1,
  safeAgentBriefGoalTextV1,
  serializeAgentBriefListV1,
  type AgentBriefV1,
} from './agentBrief';
import { AGENT_RUN_ID_PATTERN, safeAgentRunGoalTextV1 } from '@/lib/automation/agent/agentRunProtocol';
import { AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP } from '@/lib/shell/agentWorkspaceGoalDraft';

function baseBrief(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    id: 'brief-0001',
    queuedAt: 1_700_000_000_000,
    sequence: 1,
    origin: 'creative-studio',
    goalText: 'Brighten the sky without clipping the highlights',
    ...overrides,
  };
}

describe('parseAgentBriefV1', () => {
  it('accepts a complete record and freezes the result', () => {
    const brief = parseAgentBriefV1(baseBrief());
    expect(brief).not.toBeNull();
    expect(brief).toEqual({
      schemaVersion: 1,
      id: 'brief-0001',
      queuedAt: 1_700_000_000_000,
      sequence: 1,
      origin: 'creative-studio',
      goalText: 'Brighten the sky without clipping the highlights',
    });
    expect(Object.isFrozen(brief)).toBe(true);
  });

  it('pins the goal cap to the boot-eager mailbox literal it mirrors', () => {
    expect(AGENT_BRIEF_GOAL_CHAR_CAP).toBe(AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP);
  });

  it('pins the duplicated guards byte-identical to the protocol originals', () => {
    // The duplication is a chunk-physics decision (see the module header): a
    // module statically shared by two lazy roots mints an install-precached
    // assets chunk. This test is what keeps the copies from drifting — the
    // protocol import is legal HERE because tests are never bundled.
    expect(AGENT_BRIEF_ID_PATTERN.source).toBe(AGENT_RUN_ID_PATTERN.source);
    expect(AGENT_BRIEF_ID_PATTERN.flags).toBe(AGENT_RUN_ID_PATTERN.flags);
    for (const candidate of [
      'plain goal',
      'tab\tnewline\nand cr\r stay legal',
      'nul \u0000',
      'bidi \u202e',
      'zwsp \u200b',
      'soft-hyphen \u00ad',
      'bom \ufeff',
      'del \u007f',
      'not-nfkc \ufb01',
      'a'.repeat(2_000),
      'a'.repeat(2_001),
      '',
    ]) {
      expect(safeAgentBriefGoalTextV1(candidate, 1, 2_000)).toBe(
        safeAgentRunGoalTextV1(candidate, 1, 2_000),
      );
    }
  });

  // Criterion 4, case 1: rejects an unknown own key.
  it('rejects an unknown own key', () => {
    expect(parseAgentBriefV1(baseBrief({ note: 'x' }))).toBeNull();
  });

  // Criterion 4, case 2: rejects a missing required key.
  it('rejects a missing required key', () => {
    const record = baseBrief();
    delete record.origin;
    expect(parseAgentBriefV1(record)).toBeNull();
  });

  // Criterion 4, case 3: rejects a prototype-bearing object.
  it('rejects a prototype-bearing object', () => {
    class Carrier {}
    expect(parseAgentBriefV1(Object.assign(new Carrier(), baseBrief()))).toBeNull();
  });

  // Criterion 4, case 4: rejects a goalText over the 2 000-char cap.
  it('rejects goalText over the cap', () => {
    expect(
      parseAgentBriefV1(baseBrief({ goalText: 'a'.repeat(AGENT_BRIEF_GOAL_CHAR_CAP + 1) })),
    ).toBeNull();
    expect(
      parseAgentBriefV1(baseBrief({ goalText: 'a'.repeat(AGENT_BRIEF_GOAL_CHAR_CAP) })),
    ).not.toBeNull();
  });

  // Criterion 4, case 5: rejects a region slot of 0.
  it('rejects a region slot of 0', () => {
    expect(parseAgentBriefV1(baseBrief({ regions: [{ slot: 0 }] }))).toBeNull();
  });

  // Criterion 4, case 6: rejects a region slot of 9.
  it('rejects a region slot of 9', () => {
    expect(parseAgentBriefV1(baseBrief({ regions: [{ slot: 9 }] }))).toBeNull();
    expect(
      parseAgentBriefV1(baseBrief({ regions: [{ slot: MAX_AGENT_BRIEF_REGIONS }] })),
    ).not.toBeNull();
  });

  // Criterion 4, case 7: rejects a duplicate region slot.
  it('rejects a duplicate region slot', () => {
    expect(parseAgentBriefV1(baseBrief({ regions: [{ slot: 3 }, { slot: 3 }] }))).toBeNull();
    // Descending order is also refused: ascending is what makes duplicates impossible.
    expect(parseAgentBriefV1(baseBrief({ regions: [{ slot: 4 }, { slot: 2 }] }))).toBeNull();
    expect(
      parseAgentBriefV1(baseBrief({ regions: [{ slot: 2 }, { slot: 4 }] })),
    ).not.toBeNull();
  });

  // Criterion 4, case 8: a present-but-unparseable attachments field corrupts
  // the whole record; it is never repaired by dropping the field.
  it('rejects the whole record when attachments is present but unparseable', () => {
    expect(parseAgentBriefV1(baseBrief({ attachments: 'not-a-list' }))).toBeNull();
    expect(
      parseAgentBriefV1(baseBrief({ attachments: [{ kind: 'library-document' }] })),
    ).toBeNull();
    expect(
      parseAgentBriefV1(baseBrief({ attachments: [{ kind: 'zip-bomb', ref: 'r1' }] })),
    ).toBeNull();
    expect(
      parseAgentBriefV1(
        baseBrief({ attachments: [{ kind: 'library-document', ref: 'doc-1' }] }),
      ),
    ).not.toBeNull();
  });

  it('bounds attachments at the cap and refuses present-but-empty optionals', () => {
    const attachment = { kind: 'reference-image', ref: 'img-1' };
    expect(
      parseAgentBriefV1(
        baseBrief({ attachments: Array.from({ length: MAX_AGENT_BRIEF_ATTACHMENTS + 1 }, () => attachment) }),
      ),
    ).toBeNull();
    expect(parseAgentBriefV1(baseBrief({ attachments: [] }))).toBeNull();
    expect(parseAgentBriefV1(baseBrief({ regions: [] }))).toBeNull();
  });

  it('accepts a reserved scope term and rejects an out-of-bounds one', () => {
    expect(
      parseAgentBriefV1(baseBrief({ scope: { kind: 'project-selection', documentCount: 24 } })),
    ).not.toBeNull();
    expect(
      parseAgentBriefV1(baseBrief({ scope: { kind: 'project-selection', documentCount: 0 } })),
    ).toBeNull();
    expect(
      parseAgentBriefV1(baseBrief({ scope: { kind: 'everything', documentCount: 1 } })),
    ).toBeNull();
  });

  it('rejects a wrong schema version, a bad id, and a non-integer sequence', () => {
    expect(parseAgentBriefV1(baseBrief({ schemaVersion: 2 }))).toBeNull();
    expect(parseAgentBriefV1(baseBrief({ id: '' }))).toBeNull();
    expect(parseAgentBriefV1(baseBrief({ id: 'bad id with spaces' }))).toBeNull();
    expect(parseAgentBriefV1(baseBrief({ sequence: 0 }))).toBeNull();
    expect(parseAgentBriefV1(baseBrief({ sequence: 1.5 }))).toBeNull();
    expect(parseAgentBriefV1(baseBrief({ queuedAt: -1 }))).toBeNull();
    expect(parseAgentBriefV1(baseBrief({ origin: 'somewhere-else' }))).toBeNull();
  });
});

describe('agent brief list codec', () => {
  const first = parseAgentBriefV1(baseBrief({ id: 'brief-a', sequence: 1 }))!;
  const second = parseAgentBriefV1(baseBrief({ id: 'brief-b', sequence: 2 }))!;
  const third = parseAgentBriefV1(baseBrief({ id: 'brief-c', sequence: 3 }))!;

  it('round-trips a list and orders reads by sequence, not storage order', () => {
    const text = serializeAgentBriefListV1([third, first, second]);
    const parsed = parseAgentBriefListTextV1(text, 8);
    expect(parsed).not.toBeNull();
    expect(parsed!.map((brief) => brief.id)).toEqual(['brief-a', 'brief-b', 'brief-c']);
    expect(Object.isFrozen(parsed)).toBe(true);
  });

  it('schema version constant matches what the serializer writes', () => {
    expect(AGENT_BRIEF_SCHEMA_VERSION).toBe(1);
    expect(serializeAgentBriefListV1([])).toBe(
      `{"version":"${AGENT_BRIEF_LIST_VERSION}","briefs":[]}`,
    );
  });

  it('rejects a wrong envelope, an over-cap list, and non-JSON text', () => {
    expect(parseAgentBriefListTextV1('not json', 8)).toBeNull();
    expect(parseAgentBriefListTextV1('{"briefs":[]}', 8)).toBeNull();
    expect(
      parseAgentBriefListTextV1('{"version":"agent-brief-inbox-v2","briefs":[]}', 8),
    ).toBeNull();
    expect(parseAgentBriefListTextV1(serializeAgentBriefListV1([first, second]), 1)).toBeNull();
  });

  it('rejects a duplicated id and a duplicated sequence rather than guessing order', () => {
    const duplicateId = parseAgentBriefV1(baseBrief({ id: 'brief-a', sequence: 9 }))!;
    expect(
      parseAgentBriefListTextV1(serializeAgentBriefListV1([first, duplicateId]), 8),
    ).toBeNull();
    const duplicateSequence = parseAgentBriefV1(baseBrief({ id: 'brief-z', sequence: 1 }))!;
    expect(
      parseAgentBriefListTextV1(serializeAgentBriefListV1([first, duplicateSequence]), 8),
    ).toBeNull();
  });

  it('rejects a list containing one invalid brief outright', () => {
    const briefs: readonly AgentBriefV1[] = [first, second];
    const text = serializeAgentBriefListV1(briefs).replace('"brief-b"', '""');
    expect(parseAgentBriefListTextV1(text, 8)).toBeNull();
  });
});
