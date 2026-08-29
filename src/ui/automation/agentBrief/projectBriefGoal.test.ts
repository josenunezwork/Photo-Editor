import { describe, expect, it } from 'vitest';

import {
  MAX_PROJECT_BRIEF_GOAL_BLOCK_CHARS,
  PROJECT_BRIEF_NEGATIVE_CONSTRUCTION,
  compileLibraryProjectBriefGoalBlockV1,
  inspectLibraryProjectBriefGoalBlockV1,
} from '@/lib/automation/agent/agentBriefProjectCompiler';
import type {
  LibraryProjectBriefV1,
  LibraryProjectDecisionV1,
} from '@/lib/library/types';

function brief(overrides: Partial<LibraryProjectBriefV1> = {}): LibraryProjectBriefV1 {
  return {
    objective: 'Create warm editorial portraits',
    keep: ['Natural skin tones', 'Soft window light'],
    avoid: ['Preserve highlight detail', 'Retain natural texture'],
    successChecks: ['Balanced exposure', 'Print ready contrast'],
    updatedAt: 1,
    ...overrides,
  };
}

function decision(
  id: string,
  verdict: LibraryProjectDecisionV1['verdict'],
  note: string,
): LibraryProjectDecisionV1 {
  return { id, at: Number(id.replace(/\D/gu, '')) || 1, verdict, note };
}

describe('standing project brief goal compiler', () => {
  it('compiles a full brief with positive labels and the three newest kept decisions', () => {
    const compiled = compileLibraryProjectBriefGoalBlockV1(
      'Autumn Portraits',
      brief(),
      [
        decision('d1', 'kept', 'Warm grade at twelve'),
        decision('d2', 'undone', 'Cool shadows'),
        decision('d3', 'kept', 'Square crop'),
        decision('d4', 'kept', 'Subtle grain'),
        decision('d5', 'kept', 'Soft vignette'),
      ],
    );

    expect(compiled).toBe(
      'Project brief: Autumn Portraits\n' +
      'Objective: Create warm editorial portraits\n' +
      'Keep: Natural skin tones; Soft window light\n' +
      'Constraints: Preserve highlight detail; Retain natural texture\n' +
      'Success checks: Balanced exposure; Print ready contrast\n' +
      'Settled: Square crop; Subtle grain; Soft vignette',
    );
    expect(
      PROJECT_BRIEF_NEGATIVE_CONSTRUCTION.test(
        compiled!.normalize('NFKC').toLocaleLowerCase('en-US'),
      ),
    ).toBe(false);
  });

  it('refuses a negative construction instead of emitting it', () => {
    expect(
      compileLibraryProjectBriefGoalBlockV1(
        'Autumn Portraits',
        brief({ avoid: ['no blown highlights'] }),
      ),
    ).toBeNull();
    expect(
      inspectLibraryProjectBriefGoalBlockV1(
        'Autumn Portraits',
        brief({ avoid: ['no blown highlights'] }),
      ),
    ).toEqual({ ok: false, code: 'constraints' });
  });

  it('refuses rather than truncating an otherwise safe block over its reserved share', () => {
    const longPhrase = 'soft tonal transitions '.repeat(10).trim();
    const oversized = brief({
      objective: 'warm tones '.repeat(35).trim(),
      keep: Array.from({ length: 6 }, () => longPhrase),
      avoid: [],
      successChecks: [],
    });
    const inspected = inspectLibraryProjectBriefGoalBlockV1(
      'Autumn Portraits',
      oversized,
    );

    expect(inspected).toEqual({ ok: false, code: 'block-too-long' });
    expect(compileLibraryProjectBriefGoalBlockV1('Autumn Portraits', oversized)).toBeNull();
    expect(MAX_PROJECT_BRIEF_GOAL_BLOCK_CHARS).toBe(1_000);
  });

  it('requires useful brief content and rejects locators or authority language', () => {
    expect(
      inspectLibraryProjectBriefGoalBlockV1(
        'Autumn Portraits',
        brief({ objective: '', keep: [], avoid: [], successChecks: [] }),
      ),
    ).toEqual({ ok: false, code: 'empty' });
    expect(
      inspectLibraryProjectBriefGoalBlockV1(
        'Autumn Portraits',
        brief({ objective: 'Use https://example.com/look' }),
      ),
    ).toEqual({ ok: false, code: 'objective' });
    expect(
      inspectLibraryProjectBriefGoalBlockV1(
        'Autumn Portraits',
        brief({ objective: 'Reuse the provider token' }),
      ),
    ).toEqual({ ok: false, code: 'objective' });
  });
});
