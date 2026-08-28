import { describe, expect, it } from 'vitest';

import {
  MAX_AGENT_BRIEF_ATTACHMENT_DECODED_BYTES_V1,
  MAX_AGENT_BRIEF_ATTACHMENT_SOURCE_BYTES_V1,
  admitAgentBriefAttachmentBudgetV1,
  agentBriefAttachmentBudgetLabelV1,
  type AgentBriefAttachmentBudgetItemV1,
} from './agentBriefAttachmentBudget';

function item(
  id: string,
  sourceByteLength = 1,
  decodedByteLength = 1,
): AgentBriefAttachmentBudgetItemV1 {
  return Object.freeze({ id, sourceByteLength, decodedByteLength });
}

describe('Agent brief attachment budget', () => {
  it('refuses the fifth attachment without dropping any accepted attachment', () => {
    const accepted = Object.freeze([
      item('one'),
      item('two'),
      item('three'),
      item('four'),
    ]);

    const result = admitAgentBriefAttachmentBudgetV1(accepted, item('five'));

    expect(result.status).toBe('refused');
    expect(result.attachments).toBe(accepted);
    expect(result.attachments.map(({ id }) => id)).toEqual([
      'one',
      'two',
      'three',
      'four',
    ]);
    if (result.status === 'refused') {
      expect(result.limit).toBe('attachment-count');
      expect(result.reason).toContain('at most 4 attachments');
      expect(result.reason).toContain('by 1 attachment');
      expect(result.reason).toContain('4 existing attachments remain');
    }
  });

  it('names the source and decoded byte limit and the exact overage', () => {
    const source = admitAgentBriefAttachmentBudgetV1(
      [item('kept', MAX_AGENT_BRIEF_ATTACHMENT_SOURCE_BYTES_V1, 0)],
      item('next', 7, 0),
    );
    expect(source.status).toBe('refused');
    if (source.status === 'refused') {
      expect(source.limit).toBe('source-bytes');
      expect(source.reason).toContain('8 MiB of encoded source bytes');
      expect(source.reason).toContain('7 bytes');
    }

    const decoded = admitAgentBriefAttachmentBudgetV1(
      [item('kept', 0, MAX_AGENT_BRIEF_ATTACHMENT_DECODED_BYTES_V1)],
      item('next', 0, 1),
    );
    expect(decoded.status).toBe('refused');
    if (decoded.status === 'refused') {
      expect(decoded.limit).toBe('decoded-bytes');
      expect(decoded.reason).toContain('8 MiB of decoded RGBA bytes');
      expect(decoded.reason).toContain('1 byte;');
    }
  });

  it('displays a running count, source ledger, and decoded ledger', () => {
    expect(
      agentBriefAttachmentBudgetLabelV1([
        item('one', 1024 * 1024, 2 * 1024 * 1024),
      ]),
    ).toBe('1/4 attachments · 1.00/8.00 MiB source · 2.00/8.00 MiB decoded');
  });
});
