import { describe, expect, it } from 'vitest';

import {
  agentCircleItNounPreflightV1,
  circleItInspectionIsSettledV1,
  readCircleItNounV1,
  type CircleItSettledInspectionV1,
} from './agentCircleItNounPreflight';

const SETTLED: CircleItSettledInspectionV1 = Object.freeze({
  grid: Object.freeze({ width: 64, height: 64 }),
  selected: Object.freeze({ sampleCount: 0 }),
  complement: Object.freeze({ sampleCount: 4_096 }),
});

const local = { runSource: 'local-planner' as const, inspection: SETTLED };

describe('readCircleItNounV1', () => {
  it('reads each noun of the closed set on a word boundary', () => {
    expect(readCircleItNounV1('brighten the subject a little')).toBe('subject');
    expect(readCircleItNounV1('darken the background by 20')).toBe('background');
    expect(readCircleItNounV1('warm the sky')).toBe('sky');
    expect(readCircleItNounV1('soften the face')).toBe('face');
  });

  it('does not match a noun inside another word', () => {
    expect(readCircleItNounV1('increase the surface contrast')).toBeNull();
    expect(readCircleItNounV1('reduce interface glare')).toBeNull();
  });

  it('refuses a goal naming two different regions', () => {
    expect(readCircleItNounV1('brighten the subject and darken the background')).toBe('ambiguous');
  });

  it('reads nothing from an empty or non-string goal', () => {
    expect(readCircleItNounV1('')).toBeNull();
    expect(readCircleItNounV1('   ')).toBeNull();
    expect(readCircleItNounV1(undefined as unknown as string)).toBeNull();
  });
});

describe('circleItInspectionIsSettledV1', () => {
  it('accepts a bounded reading with at least one sampled cell', () => {
    expect(circleItInspectionIsSettledV1(SETTLED)).toBe(true);
  });

  it('refuses an absent reading', () => {
    expect(circleItInspectionIsSettledV1(null)).toBe(false);
    expect(circleItInspectionIsSettledV1(undefined)).toBe(false);
  });

  it('refuses a reading in which nothing was sampled', () => {
    expect(circleItInspectionIsSettledV1({ ...SETTLED, complement: { sampleCount: 0 } })).toBe(false);
  });

  it('refuses a degenerate grid', () => {
    expect(circleItInspectionIsSettledV1({ ...SETTLED, grid: { width: 0, height: 64 } })).toBe(false);
    expect(circleItInspectionIsSettledV1({ ...SETTLED, grid: { width: 64, height: 0 } })).toBe(false);
  });

  it('accepts a reading that exactly fills its grid, and refuses one that overflows it', () => {
    const grid = { width: 64, height: 64 };
    expect(circleItInspectionIsSettledV1({ grid, selected: { sampleCount: 96 }, complement: { sampleCount: 4_000 } })).toBe(true);
    // More sampled cells than the grid can hold is not a reading of that grid.
    expect(circleItInspectionIsSettledV1({ grid, selected: { sampleCount: 97 }, complement: { sampleCount: 4_000 } })).toBe(false);
  });

  it('refuses counts that are not counts', () => {
    expect(circleItInspectionIsSettledV1({ ...SETTLED, selected: { sampleCount: -1 } })).toBe(false);
    expect(circleItInspectionIsSettledV1({ ...SETTLED, selected: { sampleCount: 1.5 } })).toBe(false);
    expect(circleItInspectionIsSettledV1({ ...SETTLED, selected: { sampleCount: Number.NaN } })).toBe(false);
  });
});

describe('agentCircleItNounPreflightV1 — what it refuses', () => {
  it('is inert on every seat but the keyless local planner', () => {
    for (const runSource of ['gemini', 'openai', undefined, 'local']) {
      const result = agentCircleItNounPreflightV1('brighten the subject', { runSource, inspection: SETTLED });
      expect(result).toEqual({ kind: 'inert', noun: null, reason: 'wrong-source' });
    }
  });

  it('is inert for a goal with no region noun at all', () => {
    expect(agentCircleItNounPreflightV1('add 10 warmth', local)).toEqual({ kind: 'inert', noun: null, reason: 'no-noun' });
  });

  it('is inert for two competing nouns', () => {
    expect(agentCircleItNounPreflightV1('brighten the subject and the sky', local))
      .toEqual({ kind: 'inert', noun: null, reason: 'ambiguous-noun' });
  });

  it('admits no noun over a document with no settled inspection pair', () => {
    for (const inspection of [
      null,
      undefined,
      { grid: { width: 64, height: 64 }, selected: { sampleCount: 0 }, complement: { sampleCount: 0 } },
      { grid: { width: 0, height: 0 }, selected: { sampleCount: 1 }, complement: { sampleCount: 1 } },
    ]) {
      const result = agentCircleItNounPreflightV1('brighten the subject', {
        runSource: 'local-planner',
        inspection: inspection as CircleItSettledInspectionV1 | null,
      });
      expect(result).toEqual({ kind: 'inert', noun: 'subject', reason: 'unsettled-document' });
    }
  });

  it('refuses face without a human region, and never maps it onto subject or skin', () => {
    const result = agentCircleItNounPreflightV1('soften the face', local);
    expect(result).toEqual({ kind: 'face-refusal', noun: 'face' });
    expect(JSON.stringify(result)).not.toContain('subject');
    expect(JSON.stringify(result)).not.toContain('skin');
  });
});

describe('agentCircleItNounPreflightV1 — what it proposes', () => {
  it('maps each supported noun onto its shipped candidate', () => {
    expect(agentCircleItNounPreflightV1('brighten the subject', local)).toMatchObject({
      kind: 'candidate', noun: 'subject', candidate: 'subject', region: 'ring', experimental: false,
    });
    expect(agentCircleItNounPreflightV1('darken the background', local)).toMatchObject({
      kind: 'candidate', noun: 'background', candidate: 'background', experimental: false,
    });
  });

  it('keeps sky an experimental estimate', () => {
    expect(agentCircleItNounPreflightV1('warm the sky', local)).toMatchObject({
      kind: 'candidate', noun: 'sky', candidate: 'sky-estimate', experimental: true,
    });
  });

  it('prefers the region the person already made over asking for a ring', () => {
    expect(agentCircleItNounPreflightV1('brighten the subject', { ...local, hasLiveSelection: true }))
      .toMatchObject({ region: 'current-selection' });
    expect(agentCircleItNounPreflightV1('brighten the subject', { ...local, hasLiveSelection: false }))
      .toMatchObject({ region: 'ring' });
  });

  it('lets face compile against a human region, without claiming a face was found', () => {
    const result = agentCircleItNounPreflightV1('soften the face', { ...local, hasLiveSelection: true });
    expect(result).toEqual({ kind: 'human-region', noun: 'face' });
    expect(JSON.stringify(result)).not.toContain('candidate');
  });

  it('returns frozen results, so no caller can edit an admission after the fact', () => {
    expect(Object.isFrozen(agentCircleItNounPreflightV1('brighten the subject', local))).toBe(true);
    expect(Object.isFrozen(agentCircleItNounPreflightV1('nothing here', local))).toBe(true);
  });
});
