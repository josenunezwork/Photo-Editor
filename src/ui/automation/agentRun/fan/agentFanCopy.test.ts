import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  AGENT_LOCAL_PLANNER_REFUSAL_COPY,
} from '@/lib/automation/agent/local/agentLocalPlanner';

import {
  AGENT_CANVAS_REPLY_APPROVE_COPY,
  AGENT_CANVAS_REPLY_VERB_CANCEL_COPY,
  AGENT_FAN_BODY_COPY,
  AGENT_FAN_EMPTY_BODY_COPY,
  AGENT_FAN_GROUP_LABEL,
  AGENT_FAN_OCCUPIED_COPY,
  AGENT_FAN_UNAVAILABLE_COPY,
  AGENT_FAN_VISUAL_LABEL_COPY,
  agentFanApproveLabelV1,
  agentFanArmedCaptionV1,
  agentFanAuditionCaptionV1,
  agentFanKeptCopyV1,
  agentFanPreviewLabelV1,
  agentFanStaleCopyV1,
} from './agentFanCopy';

/**
 * Blank comment prose, preserving line structure, before any source scan.
 *
 * The house rule from `touchConsentInvariant.test.ts` and the shipped copy
 * scanners: the likeliest place a banned string appears is the comment
 * explaining why it is banned, and a guard that fires on its own documentation
 * teaches people to delete the explanation.
 */
function blankComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//gu, (block) => block.replace(/[^\n]/gu, ' '))
    .replace(/^[ \t]*\/\/.*$/gmu, (line) => line.replace(/./gu, ' '));
}

const MODULE_SOURCE = blankComments(
  readFileSync(join(import.meta.dirname, 'agentFanCopy.ts'), 'utf8'),
);

const SENTENCES: readonly string[] = [
  AGENT_FAN_BODY_COPY,
  AGENT_FAN_EMPTY_BODY_COPY,
  AGENT_FAN_OCCUPIED_COPY,
  AGENT_FAN_UNAVAILABLE_COPY,
  agentFanAuditionCaptionV1('Clarity Pop', 1, 2),
  agentFanArmedCaptionV1('Clarity Pop'),
  agentFanStaleCopyV1('Clarity Pop'),
  agentFanKeptCopyV1('Clarity Pop'),
];

describe('the fan vocabulary', () => {
  it('names the surface once, in Title Case, without calling plan presets Looks', () => {
    expect(AGENT_FAN_GROUP_LABEL).toBe('Try These Options');
    expect(MODULE_SOURCE).not.toContain('Try These Looks');
  });

  it('uses the program verbs rather than minting new ones', () => {
    expect(AGENT_CANVAS_REPLY_APPROVE_COPY).toBe('Approve');
    expect(AGENT_CANVAS_REPLY_VERB_CANCEL_COPY).toBe('Cancel');
    expect(agentFanApproveLabelV1('Vivid')).toBe('Approve “Vivid” as one undoable edit');
    expect(agentFanPreviewLabelV1('Vivid')).toBe('Preview “Vivid” on the canvas');
    // The retired strings never come back.
    for (const banned of ['Cancel Preview', 'Back to Choices', 'Apply “'])
      expect(MODULE_SOURCE, banned).not.toContain(banned);
  });

  it('never promises Space, which is canvas pan', () => {
    expect(MODULE_SOURCE).not.toContain('Enter or Space');
    expect(agentFanAuditionCaptionV1('Vivid', 2, 4)).toContain(
      'Press Enter to approve it, or Escape to restore.',
    );
    expect(agentFanAuditionCaptionV1('Vivid', 2, 4)).toContain('2 of 4');
    expect(agentFanAuditionCaptionV1('Vivid', 2, 4)).toContain('shipped Look');
  });

  it('says nothing has been applied wherever a frame is on the canvas', () => {
    expect(agentFanAuditionCaptionV1('Vivid', 1, 2)).toContain('Nothing has been applied.');
    expect(agentFanArmedCaptionV1('Vivid')).toContain('Nothing has been applied.');
    expect(agentFanStaleCopyV1('Vivid')).toContain('Nothing was applied.');
    expect(AGENT_FAN_UNAVAILABLE_COPY).toContain('Nothing changed in your document.');
    expect(AGENT_FAN_VISUAL_LABEL_COPY).toContain('Not applied');
  });

  it('keeps curly quotes, ASCII-dot-free ellipses and complete-sentence periods', () => {
    for (const sentence of SENTENCES) {
      expect(sentence, sentence).not.toContain('"');
      expect(sentence, sentence).not.toContain('...');
      expect(sentence.trimEnd().endsWith('.'), sentence).toBe(true);
    }
    for (const label of [agentFanPreviewLabelV1('Vivid'), agentFanApproveLabelV1('Vivid')]) {
      // Control names, not sentences: no terminal period.
      expect(label.endsWith('.'), label).toBe(false);
      expect(label).toContain('“');
      expect(label).toContain('”');
    }
  });

  it('replaces none of the planner’s closed refusal sentences', () => {
    for (const reason of ['goal-unmatched', 'no-safe-action'] as const) {
      const refusal = AGENT_LOCAL_PLANNER_REFUSAL_COPY[reason];
      expect(refusal.length).toBeGreaterThan(0);
      expect(MODULE_SOURCE).not.toContain(refusal);
    }
    // The redirect keeps its own source string too.
    expect(MODULE_SOURCE).not.toContain('Show What It Can Do');
  });

  it('names no provider, no company, and no model', () => {
    for (const sentence of SENTENCES)
      expect(sentence, sentence).not.toMatch(/gemini|openai|model|provider|cloud/iu);
  });
});
