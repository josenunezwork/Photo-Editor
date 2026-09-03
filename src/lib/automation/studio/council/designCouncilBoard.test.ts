import { describe, expect, it } from 'vitest';

import {
  assessDesignCouncilDistinctnessV2,
  designCouncilSummaryV2,
  runDesignCouncilV2,
  verifyDesignCouncilBoardV2,
  type DesignCouncilAuthoredBoardV2,
  type DesignCouncilBoardV2,
  type DesignCouncilPresetBoardV2,
  type DesignCouncilRunInputV2,
  type DesignCouncilTurnPortV2,
} from './designCouncilBoard';
import { STRUCTURED_OUTPUT_CORRECTIONS_V1 } from '@/lib/automation/provider/structuredOutcome';
import { DESIGN_COUNCIL_ROLES_V2 } from './designCouncilRoles';
import {
  COUNCIL_BINDINGS,
  councilBrandKit,
  councilBrandPolicy,
  councilBrief,
  councilReferenceBoard,
  councilReferenceFacts,
  councilReplyText,
  councilSpecBody,
  type CouncilCompositionIdV2,
} from './__fixtures__/designCouncilFixtures';

interface AskedTurn {
  readonly role: string;
  readonly attempt: 1 | 2;
  readonly correction: string | null;
  readonly prompt: string;
}

/**
 * A cassette, not a transport. Each role has a script of replies indexed by
 * attempt; a role with a one-entry script answers the corrective re-ask with the
 * same text, which is what a genuinely stuck model does.
 */
function cassetteTurn(script: Readonly<Record<string, readonly string[]>>): Readonly<{
  port: DesignCouncilTurnPortV2; asked: readonly AskedTurn[];
}> {
  const asked: AskedTurn[] = [];
  const port: DesignCouncilTurnPortV2 = {
    async ask(input) {
      asked.push({
        attempt: input.attempt,
        correction: input.correction === null ? null : input.correction.text,
        prompt: input.prompt,
        role: input.role,
      });
      const replies = script[input.role] ?? [];
      return replies[input.attempt - 1] ?? replies[replies.length - 1] ?? '';
    },
  };
  return { asked, port };
}

function validScript(
  compositions: Readonly<Record<string, CouncilCompositionIdV2>>,
): Record<string, readonly string[]> {
  return Object.fromEntries(Object.entries(compositions).map(([role, composition]) => [
    role, [councilReplyText({ composition, role, title: `${composition} for ${role}` })],
  ]));
}

function runInput(
  turn: DesignCouncilTurnPortV2 | null,
  overrides: Partial<DesignCouncilRunInputV2> = {},
): DesignCouncilRunInputV2 {
  return {
    bindings: COUNCIL_BINDINGS,
    brief: councilBrief(),
    fallback: { brandPolicy: councilBrandPolicy(), references: councilReferenceBoard() },
    kit: councilBrandKit(),
    provider: 'anthropic',
    referenceFacts: councilReferenceFacts(),
    turn,
    ...overrides,
  };
}

function authored(board: DesignCouncilBoardV2 | null): DesignCouncilAuthoredBoardV2 {
  expect(board).not.toBeNull();
  expect(board!.tier).toBe('provider-authored');
  return board as DesignCouncilAuthoredBoardV2;
}

function preset(board: DesignCouncilBoardV2 | null): DesignCouncilPresetBoardV2 {
  expect(board).not.toBeNull();
  expect(board!.tier).toBe('local-system-preset');
  return board as DesignCouncilPresetBoardV2;
}

const THREE_DISTINCT = Object.freeze({
  'art-director': 'wide', 'image-color': 'stack', 'layout-type': 'left',
} as const);

describe('the real council', () => {
  it('turns one brief into three model-authored, grammar-valid, measurably distinct directions', async () => {
    const cassette = cassetteTurn(validScript(THREE_DISTINCT));
    const board = authored(await runDesignCouncilV2(runInput(cassette.port)));

    expect(board.directions).toHaveLength(3);
    expect(board.directions.every((direction) => direction.authoredBy === 'provider-authored')).toBe(true);
    expect(board.directions.map((direction) => direction.role)).toEqual([...DESIGN_COUNCIL_ROLES_V2].slice(0, 3));
    expect(board.distinctness.state).toBe('distinct');
    // Every unordered pair of three was actually measured, not just the verdict.
    expect(board.distinctness.pairsMeasured).toBe(3);
    expect(board.withheld).toHaveLength(0);
    expect(board.refusals).toHaveLength(0);
    expect(board.summary).toBe('3 of 3 directions valid; 3 structurally independent');
    expect(await verifyDesignCouncilBoardV2(board, {
      bindings: COUNCIL_BINDINGS,
      brief: councilBrief(),
      fallback: { brandPolicy: councilBrandPolicy(), references: councilReferenceBoard() },
    })).toBe(true);
  });

  it('asks each role its own question, and spends at most one call per role', async () => {
    const cassette = cassetteTurn(validScript(THREE_DISTINCT));
    await runDesignCouncilV2(runInput(cassette.port));

    expect(cassette.asked).toHaveLength(3);
    expect(new Set(cassette.asked.map((turn) => turn.role)).size).toBe(3);
    // Independence is in the questions, so the prompts must actually differ.
    expect(new Set(cassette.asked.map((turn) => turn.prompt)).size).toBe(3);
    expect(cassette.asked.every((turn) => turn.correction === null)).toBe(true);
  });

  it('reports two of three as a result, not as a failure', async () => {
    const cassette = cassetteTurn({
      ...validScript(THREE_DISTINCT),
      'image-color': ['{"version":"design-council-v2","kind":"design-council-reply","role":"image-color","title":"Hex","spec":{}}'],
    });
    const board = authored(await runDesignCouncilV2(runInput(cassette.port)));

    expect(board.directions).toHaveLength(2);
    expect(board.requested).toBe(3);
    expect(board.summary).toBe('2 of 3 directions valid; 2 structurally independent');
    expect(board.refusals).toEqual([
      { detail: 'body-grammar-refused', refusal: 'structured-output-invalid', role: 'image-color' },
    ]);
    // A partial council is still a council: no preset was substituted for the gap.
    expect(board.tier).toBe('provider-authored');
  });

  it('spends the one corrective re-ask and never echoes the rejected reply', async () => {
    const cassette = cassetteTurn({
      ...validScript(THREE_DISTINCT),
      'layout-type': [
        'here you go: {"spec": true}',
        councilReplyText({ composition: 'left', role: 'layout-type', title: 'Left column' }),
      ],
    });
    const board = authored(await runDesignCouncilV2(runInput(cassette.port)));

    expect(board.directions).toHaveLength(3);
    expect(board.directions.find((direction) => direction.role === 'layout-type')?.attempts).toBe(2);
    const retried = cassette.asked.filter((turn) => turn.role === 'layout-type');
    expect(retried.map((turn) => turn.attempt)).toEqual([1, 2]);
    expect(retried[1]!.correction).toBe(STRUCTURED_OUTPUT_CORRECTIONS_V1['return-one-json-object'].text);
    expect(retried[1]!.correction).not.toContain('here you go');
    // The acceptance bar: three directions inside six provider calls.
    expect(cassette.asked.length).toBeLessThanOrEqual(6);
  });

  it('refuses a collapsed set and shows the board short, with the reason that shortened it', async () => {
    const cassette = cassetteTurn(validScript({
      'art-director': 'wide', 'image-color': 'stack', 'layout-type': 'variation',
    }));
    const board = authored(await runDesignCouncilV2(runInput(cassette.port)));

    expect(board.distinctness.state).toBe('collapsed');
    expect(board.distinctness.pairsMeasured).toBe(3);
    expect(board.directions).toHaveLength(2);
    expect(board.withheld).toHaveLength(1);
    // `wide` and `variation` are the same composition recoloured; one of them goes.
    expect(['art-director', 'layout-type']).toContain(board.withheld[0]!.direction.role);
    expect(board.withheld[0]!.reason).toBe(board.distinctness.reason);
    expect(board.withheld[0]!.reason).toContain('variations of one composition');
    expect(board.summary)
      .toBe('3 of 3 directions valid; 2 structurally independent, 1 withheld as variations');
    expect(await verifyDesignCouncilBoardV2(board, {
      bindings: COUNCIL_BINDINGS,
      brief: councilBrief(),
      fallback: { brandPolicy: councilBrandPolicy(), references: councilReferenceBoard() },
    })).toBe(true);
  });

  it('never calls a single surviving direction a distinct board', async () => {
    const cassette = cassetteTurn({
      ...validScript(THREE_DISTINCT), 'image-color': ['nope'], 'layout-type': ['nope'],
    });
    const board = authored(await runDesignCouncilV2(runInput(cassette.port)));

    expect(board.directions).toHaveLength(1);
    expect(board.distinctness.state).toBe('not-comparable');
    expect(board.distinctness.pairsMeasured).toBe(0);
    expect(board.distinctness.reason).toContain('a board of one is not a distinct board');
    expect(board.summary).toBe('1 of 3 directions valid; independence not measured');
  });

  it('reports a transport that died as a transport failure, not as a bad reply', async () => {
    const port: DesignCouncilTurnPortV2 = {
      async ask(input) {
        if (input.role === 'image-color') throw new Error('socket hung up');
        return councilReplyText({
          composition: THREE_DISTINCT[input.role as keyof typeof THREE_DISTINCT],
          role: input.role,
          title: input.role,
        });
      },
    };
    const board = authored(await runDesignCouncilV2(runInput(port)));

    expect(board.refusals).toEqual([
      { detail: null, refusal: 'transport-failed', role: 'image-color' },
    ]);
  });

  it('refuses a council seated outside one to five', async () => {
    const cassette = cassetteTurn(validScript(THREE_DISTINCT));
    await expect(runDesignCouncilV2(runInput(cassette.port, { directions: 6 }))).rejects.toThrow(TypeError);
    await expect(runDesignCouncilV2(runInput(cassette.port, { directions: 0 }))).rejects.toThrow(TypeError);
  });
});

describe('the labelled preset fallback tier', () => {
  it('answers with shipped presets when no provider is configured, and says so', async () => {
    const board = preset(await runDesignCouncilV2(runInput(null)));

    expect(board.fallbackReason).toBe('no-provider');
    expect(board.presets.every((preset) => preset.authoredBy === 'local-system-preset')).toBe(true);
    // Nothing here was measured by the V2 metric, and the board does not pretend it was.
    expect(board.distinctness.state).toBe('not-measured');
    expect(board.summary).toContain('shipped system presets, not authored directions');
    expect(board.summary).toContain('0 of 3 directions valid');
    // There is no field on this arm through which a preset could be read as authored.
    expect('directions' in board).toBe(false);
  });

  it('falls back only when every direction was refused, and keeps the refusals', async () => {
    const cassette = cassetteTurn({ 'art-director': [''], 'image-color': [''], 'layout-type': [''] });
    const board = preset(await runDesignCouncilV2(runInput(cassette.port)));

    expect(board.fallbackReason).toBe('all-directions-refused');
    expect(board.refusals.map((entry) => entry.role).sort()).toEqual(['art-director', 'image-color', 'layout-type']);
    expect(await verifyDesignCouncilBoardV2(board, {
      bindings: COUNCIL_BINDINGS,
      brief: councilBrief(),
      fallback: { brandPolicy: councilBrandPolicy(), references: councilReferenceBoard() },
    })).toBe(true);
  });

  it('refuses a preset arm whose presets were not the ones this brief regenerates', async () => {
    const board = preset(await runDesignCouncilV2(runInput(null)));
    const forged: DesignCouncilPresetBoardV2 = { ...board, presets: board.presets.slice(0, 2) };

    expect(await verifyDesignCouncilBoardV2(forged, {
      bindings: COUNCIL_BINDINGS,
      brief: councilBrief(),
      fallback: { brandPolicy: councilBrandPolicy(), references: councilReferenceBoard() },
    })).toBe(false);
  });
});

describe('board verification', () => {
  const material = {
    bindings: COUNCIL_BINDINGS,
    brief: councilBrief(),
    fallback: { brandPolicy: councilBrandPolicy(), references: councilReferenceBoard() },
  };

  it('refuses a board that claims a distinctness it does not have', async () => {
    const cassette = cassetteTurn(validScript({
      'art-director': 'wide', 'image-color': 'stack', 'layout-type': 'variation',
    }));
    const collapsed = authored(await runDesignCouncilV2(runInput(cassette.port)));

    // Put the withheld variation back on the board and relabel the verdict, then
    // rebuild the summary so the lie is internally consistent.
    const overstated: DesignCouncilAuthoredBoardV2 = {
      ...collapsed,
      directions: [...collapsed.directions, ...collapsed.withheld.map((entry) => entry.direction)],
      distinctness: {
        distinctSubset: collapsed.distinctness.distinctSubset,
        pairsMeasured: 3,
        reason: null,
        report: collapsed.distinctness.report!,
        state: 'distinct',
      },
      summary: '',
      withheld: [],
    };
    const sealed = { ...overstated, summary: designCouncilSummaryV2(overstated) };

    expect(await verifyDesignCouncilBoardV2(sealed, material)).toBe(false);
  });

  it('refuses a board whose summary counts something other than what it shows', async () => {
    const cassette = cassetteTurn(validScript(THREE_DISTINCT));
    const board = authored(await runDesignCouncilV2(runInput(cassette.port)));

    expect(await verifyDesignCouncilBoardV2(
      { ...board, summary: '5 of 3 directions valid; 5 structurally independent' },
      material,
    )).toBe(false);
  });

  it('refuses a board carrying two directions from one role', async () => {
    const cassette = cassetteTurn(validScript(THREE_DISTINCT));
    const board = authored(await runDesignCouncilV2(runInput(cassette.port)));
    const twice: DesignCouncilAuthoredBoardV2 = {
      ...board,
      directions: [board.directions[0]!, { ...board.directions[1]!, role: board.directions[0]!.role }],
    };

    expect(await verifyDesignCouncilBoardV2({ ...twice, summary: designCouncilSummaryV2(twice) }, material)).toBe(false);
  });
});

describe('council distinctness states', () => {
  it('reports not-comparable rather than distinct for a set of one', () => {
    const spec = councilSpecBody('wide');
    const assessment = assessDesignCouncilDistinctnessV2([{ id: 'only', spec: spec as never }]);

    expect(assessment.state).toBe('not-comparable');
    expect(assessment.pairsMeasured).toBe(0);
  });

  it('reports not-comparable when the metric refuses the set outright', () => {
    const assessment = assessDesignCouncilDistinctnessV2([
      { id: 'a', spec: { elements: 'not an array' } as never },
      { id: 'b', spec: { elements: 'not an array' } as never },
    ]);

    expect(assessment.state).toBe('not-comparable');
    expect(assessment.reason).toContain('refused this set');
  });
});
