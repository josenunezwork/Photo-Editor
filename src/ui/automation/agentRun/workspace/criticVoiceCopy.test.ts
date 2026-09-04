import { describe, expect, it } from 'vitest';

import * as agentEditCriticModule from '@/lib/automation/agent/agentEditCritic';
import type {
  AgentEditCriticCodeV1,
  AgentEditCriticFindingV1,
} from '@/lib/automation/agent/agentEditCritic';
import {
  agentCriticRuntimeFromModuleV1,
  type AgentCriticRuntimeAdapterV1,
} from '@/lib/automation/agent/review/agentCriticProjectionV1';

import * as copyModule from './copy';
import {
  CRITIC_VOICE_COPY_V1,
  agentCriticChecksNotMeasuredCopyV1,
  agentCriticFrameSuggestionNameV1,
  agentCriticVoiceSentenceV1,
} from './copy';
import {
  criticVoiceForCodeV1,
  formatCriticNotMeasuredV1,
  formatCriticVoiceV1,
} from './criticVoiceCopy';

const ADAPTER = agentCriticRuntimeFromModuleV1(agentEditCriticModule).adapter;
const CODES = agentEditCriticModule.AGENT_EDIT_CRITIC_CODES_V1;

function finding(
  code: AgentEditCriticCodeV1,
  magnitudeBp: number,
): AgentEditCriticFindingV1 {
  return { code, magnitudeBp, severity: 'caution' };
}

describe('CR8 §3.1 — the closed voice table', () => {
  it('gives every shipped code exactly one entry and adds no key of its own', () => {
    expect(Object.keys(CRITIC_VOICE_COPY_V1).sort()).toEqual([...CODES].sort());
    for (const code of CODES) {
      const voice = criticVoiceForCodeV1(code);
      expect(voice, code).not.toBeNull();
      expect(typeof voice?.label).toBe('string');
      expect(voice?.stance.endsWith('.'), code).toBe(true);
    }
  });

  it('draws from five labels and seven stance words, and no others', () => {
    const labels = new Set(Object.values(CRITIC_VOICE_COPY_V1).map((voice) => voice.label));
    const stances = new Set(Object.values(CRITIC_VOICE_COPY_V1).map((voice) => voice.stance));
    expect([...labels].sort()).toEqual(['Archivist', 'Colourist', 'Kid', 'Minimalist', 'Printer']);
    expect([...stances].sort()).toEqual([
      'Contain.', 'Ease.', 'Neutralise.', 'Protect.', 'Push.', 'Separate.', 'Smooth.',
    ]);
  });

  it('gives the two clipping codes one shared voice, because they are one class', () => {
    expect(CRITIC_VOICE_COPY_V1['highlight-clipping-introduced'])
      .toEqual(CRITIC_VOICE_COPY_V1['shadow-clipping-introduced']);
    expect(CRITIC_VOICE_COPY_V1['highlight-clipping-introduced'])
      .toEqual({ label: 'Printer', stance: 'Protect.' });
  });

  it('uses no stance word that collides with a program verb', () => {
    // north-star §11 item 3: "Restore" is not a string in this program, and a
    // stance that matched an action verb would read as an offered action rather
    // than a reading of the pixels.
    const programVerbs = /^(Approve|Keep|Cancel|Put Back|Back to Review|Restore|Undo|Apply)\.?$/i;
    for (const voice of Object.values(CRITIC_VOICE_COPY_V1)) {
      expect(voice.stance, voice.stance).not.toMatch(programVerbs);
    }
  });
});

describe('CR8 §3.1 — no taste, no verdict about the photograph', () => {
  // The evaluator's own lexicon, widened by §3.1's four extra banned words.
  const TASTE_LEXICON =
    /\b(better|worse|good|bad|improved|degraded|quality|beautiful|ugly|looks|safe|pass|all clear)\b/i;

  it('keeps every voice-table word and every CR8 sentence free of taste', () => {
    const copy: string[] = [
      agentCriticChecksNotMeasuredCopyV1(1),
      agentCriticChecksNotMeasuredCopyV1(3),
    ];
    for (const voice of Object.values(CRITIC_VOICE_COPY_V1)) {
      copy.push(voice.label, voice.stance);
    }
    for (const code of CODES) {
      const rendered = formatCriticVoiceV1(finding(code, ADAPTER.thresholdBpByCode[code]), ADAPTER);
      expect(rendered, code).not.toBeNull();
      copy.push(rendered ?? '');
      copy.push(formatCriticNotMeasuredV1(code, ADAPTER) ?? '');
      copy.push(agentCriticFrameSuggestionNameV1('frame 2 of 4', rendered ?? ''));
    }
    for (const line of copy) {
      expect(line, line).not.toMatch(TASTE_LEXICON);
      expect(line.length).toBeGreaterThan(0);
    }
  });

  it('says nothing about the operator or the subject of the photograph', () => {
    for (const voice of Object.values(CRITIC_VOICE_COPY_V1)) {
      expect(voice.label).not.toMatch(/\byou|your|photo|image|picture\b/i);
      expect(voice.stance).not.toMatch(/\byou|your|photo|image|picture\b/i);
    }
  });
});

describe('CR8 §3.1 — the formatter delegates every number', () => {
  it('renders label, the evaluator’s own clause, and the stance word', () => {
    const highlight = finding('highlight-clipping-introduced', 240);
    const clause = agentEditCriticModule.describeAgentEditCriticFindingV1(highlight);
    expect(formatCriticVoiceV1(highlight, ADAPTER))
      .toBe(agentCriticVoiceSentenceV1('Printer', clause, 'Protect.'));
    // The clause is the evaluator's, byte for byte — the formatter never
    // reformats a percentage or a ΔE00 figure into a second house style.
    expect(formatCriticVoiceV1(highlight, ADAPTER)).toContain(clause);
  });

  it('carries the shipped clause for the large perceptual code in full', () => {
    // §3.1's own review note: the clause ends "across the image." and a surface
    // that truncated it would be quoting a sentence the evaluator never emits.
    const large = finding('perceptual-change-large', 1_400);
    expect(formatCriticVoiceV1(large, ADAPTER))
      .toBe(`Minimalist — ${agentEditCriticModule.describeAgentEditCriticFindingV1(large)} Ease.`);
  });

  it('refuses rather than guessing when the magnitude is not bounded evidence', () => {
    expect(formatCriticVoiceV1(finding('highlight-clipping-introduced', 12.5), ADAPTER)).toBeNull();
    expect(formatCriticVoiceV1(finding('highlight-clipping-introduced', -1), ADAPTER)).toBeNull();
    expect(formatCriticVoiceV1(finding('highlight-clipping-introduced', 20_001), ADAPTER))
      .toBeNull();
    expect(formatCriticVoiceV1(finding('nope' as AgentEditCriticCodeV1, 100), ADAPTER)).toBeNull();
  });

  it('refuses when the loaded evaluator returns nothing usable', () => {
    const broken: AgentCriticRuntimeAdapterV1 = {
      ...ADAPTER,
      describeFinding: () => '   ',
      describeNotMeasured: () => { throw new Error('module unavailable'); },
    };
    expect(formatCriticVoiceV1(finding('highlight-clipping-introduced', 240), broken)).toBeNull();
    expect(formatCriticNotMeasuredV1('highlight-clipping-introduced', broken)).toBeNull();
  });

  it('states an unmeasured critic without a stance word', () => {
    const line = formatCriticNotMeasuredV1('perceptual-change-large', ADAPTER);
    expect(line).toBe(agentEditCriticModule.describeAgentEditCriticUnverifiableV1(
      'perceptual-change-large',
    ));
    for (const voice of Object.values(CRITIC_VOICE_COPY_V1)) {
      expect(line).not.toContain(voice.stance);
    }
    // "not measured" is the critic word; "Not verifiable" belongs to the
    // outcome badge and means something else entirely (§1.10).
    expect(line).toContain('not measured');
    expect(line).not.toContain('Not verifiable');
  });
});

describe('CR8 §5.1 — a suggestion states the commit in its own name', () => {
  it('leads with the program’s pre-commit verb and names the reading', () => {
    const clause = agentEditCriticModule.describeAgentEditCriticFindingV1(
      finding('highlight-clipping-introduced', 240),
    );
    const name = agentCriticFrameSuggestionNameV1('frame 2 of 4', clause);
    expect(name.startsWith('Approve ')).toBe(true);
    expect(name).toContain('frame 2 of 4');
    expect(name).toContain(clause);
    expect(name).not.toMatch(/preview/i);
  });

  it('offers a history frame no committing name, because it offers no control', () => {
    // §3.3 as this lane built it: a displayed run-history frame gets readings
    // and nothing else, so there is no suggestion name for one to exist. The
    // absence is the guard — a string here would be a control nobody built.
    expect(Object.keys(copyModule).filter((name) => /History/u.test(name)
      && /Critic/u.test(name))).toEqual([]);
  });

  it('counts unmeasured checks in words a person can read', () => {
    expect(agentCriticChecksNotMeasuredCopyV1(1)).toBe('1 check not measured');
    expect(agentCriticChecksNotMeasuredCopyV1(8)).toBe('8 checks not measured');
    expect(agentCriticChecksNotMeasuredCopyV1(-3)).toBe('0 checks not measured');
  });
});
