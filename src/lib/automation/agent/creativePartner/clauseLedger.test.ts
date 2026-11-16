import { describe, expect, it } from 'vitest';
import { CREATIVE_ASSIGNMENT_BRIEF_CLAUSE_LIST_LIMIT_V1 } from './assignmentValidation';
import {
  creativeAssignmentAttemptFixtureV1,
  creativeAssignmentBriefFixtureV1,
} from './assignmentFixtures';
import type { CreativeAssignmentStageRequestV1 } from './assignmentPorts';
import type { CreativeAssignmentBriefV1, CreativeAssignmentGraphV1 } from './assignmentTypes';
import {
  creativeAssignmentFollowUpV1,
  interpretCreativeAssignmentLocallyV1,
  type CreativeAssignmentConversationV1,
} from './intentCompiler';
import {
  CREATIVE_ASSIGNMENT_REPLY_COPY_V1,
  describeCreativeAssignmentClauseBudgetHintV1,
  describeCreativeAssignmentDraftReplyV1,
} from './replyLine';

const EMPTY: CreativeAssignmentGraphV1 = {
  version: 'creative-assignment-graph-v1',
  sourceDigest: 'a'.repeat(64),
  operations: [],
  regions: [],
  protection: null,
};

type Input = CreativeAssignmentStageRequestV1 & {
  text: string;
  conversation?: CreativeAssignmentConversationV1 | null;
};

function buildRequest(
  text: string,
  graph: CreativeAssignmentGraphV1,
  brief: CreativeAssignmentBriefV1,
  revision: number,
  conversation: CreativeAssignmentConversationV1 | null,
): Input {
  return {
    attempt: { ...creativeAssignmentAttemptFixtureV1(), intentRevision: revision },
    brief: { ...brief, intentRevision: revision },
    graph,
    currentDraft: null,
    scope: { kind: 'whole-photo' },
    text,
    conversation,
  };
}

describe('clauseLedger and indefinite steering conversations', () => {
  it('runs a 25-turn conversation with recipes, hints, undos, and steering without ever hitting clause-budget', () => {
    let graph = EMPTY;
    let brief: CreativeAssignmentBriefV1 = {
      ...creativeAssignmentBriefFixtureV1(),
      originalText: 'make it warmer',
      clauses: [],
      intentRevision: 0,
    };
    const steps: { before: CreativeAssignmentGraphV1; after: CreativeAssignmentGraphV1; text: string }[] = [];
    let lastBasis: { before: CreativeAssignmentGraphV1; after: CreativeAssignmentGraphV1; wordings: readonly string[] } | null = null;

    const turns = [
      'make it warmer',
      'a little less',
      'brighten it',
      'not that much',
      'add a unicorn',
      'more contrast',
      'dial it back',
      'boost vibrance',
      'way more',
      'make it sharper',
      'undo that',
      'add film grain',
      'ease off',
      'add a vignette',
      'too much',
      'give it a vintage film look',
      'lifted shadows',
      'less of that',
      'recovered highlights',
      'undo that',
      'sepia',
      'undo that',
      'glow',
      'a little less',
      'start over',
    ] as const;

    for (let i = 0; i < turns.length; i += 1) {
      const text = turns[i]!;
      const lastStep = steps.at(-1) ?? null;
      const firstStep = steps[0] ?? null;
      const conversation: CreativeAssignmentConversationV1 = {
        lastChange: lastBasis,
        lastStep,
        firstStep,
        baselineGraph: EMPTY,
      };
      const interpreted = interpretCreativeAssignmentLocallyV1(
        buildRequest(text, graph, brief, i + 1, conversation),
      );
      expect(interpreted.code, `turn ${i + 1} (${text})`).toBe('interpreted');
      if (interpreted.code !== 'interpreted') return;
      expect(interpreted.brief.clauses.length).toBeLessThanOrEqual(CREATIVE_ASSIGNMENT_BRIEF_CLAUSE_LIST_LIMIT_V1);

      const follow = creativeAssignmentFollowUpV1(text)?.kind;
      if (follow === 'undo') {
        steps.pop();
        const prev = steps.at(-1);
        lastBasis = prev ? { before: prev.before, after: prev.after, wordings: [prev.text] } : null;
      } else if (follow === 'reset') {
        steps.length = 0;
        lastBasis = null;
      } else if (JSON.stringify(interpreted.graph.operations) !== JSON.stringify(graph.operations)) {
        const step = { before: graph, after: interpreted.graph, text };
        steps.push(step);
        if (!follow) {
          lastBasis = { before: graph, after: interpreted.graph, wordings: [text] };
        }
      }
      graph = interpreted.graph;
      brief = interpreted.brief;
    }

    expect(graph.operations).toEqual([]);
  });

  it('never refuses a steering phrase even when the last change simultaneously touched eight operation slots', () => {
    const eightParts = [
      'make it warmer',
      'brighten it',
      'add clarity',
      'more contrast',
      'boost vibrance',
      'make it sharper',
      'add film grain',
      'add a vignette',
    ].join(' and ');
    const initialBrief: CreativeAssignmentBriefV1 = {
      ...creativeAssignmentBriefFixtureV1(),
      originalText: eightParts,
      clauses: [],
      intentRevision: 1,
    };
    const first = interpretCreativeAssignmentLocallyV1(buildRequest(eightParts, EMPTY, initialBrief, 1, null));
    expect(first.code).toBe('interpreted');
    if (first.code !== 'interpreted') return;
    expect(first.graph.operations).toHaveLength(8);

    const conversation: CreativeAssignmentConversationV1 = {
      lastChange: { before: EMPTY, after: first.graph, wordings: [eightParts] },
      lastStep: { before: EMPTY, after: first.graph },
      firstStep: { before: EMPTY, after: first.graph },
      baselineGraph: EMPTY,
    };

    const steered = interpretCreativeAssignmentLocallyV1(
      buildRequest('a little less', first.graph, first.brief, 2, conversation),
    );
    expect(steered.code).toBe('interpreted');
    if (steered.code !== 'interpreted') return;
    expect(steered.graph.operations).toHaveLength(8);

    const undone = interpretCreativeAssignmentLocallyV1(
      buildRequest('undo that', steered.graph, steered.brief, 3, {
        ...conversation,
        lastStep: { before: EMPTY, after: steered.graph },
      }),
    );
    expect(undone.code).toBe('interpreted');
  });

  it('describes which part was applied and which part was left out when one request exceeds the clause budget', () => {
    const nineDistinct = [
      'make it warmer',
      'brighten it',
      'add a little clarity',
      'increase contrast',
      'boost vibrance',
      'make it sharper',
      'add film grain',
      'add a vignette',
      'blur it slightly',
    ];
    const initialBrief: CreativeAssignmentBriefV1 = {
      ...creativeAssignmentBriefFixtureV1(),
      originalText: nineDistinct.join(' and '),
      clauses: [],
      intentRevision: 1,
    };
    const interpreted = interpretCreativeAssignmentLocallyV1(
      buildRequest(nineDistinct.join(' and '), EMPTY, initialBrief, 1, null),
    );
    expect(interpreted.code).toBe('interpreted');
    if (interpreted.code !== 'interpreted') return;
    expect(interpreted.clauseBudgetExceeded).toBe(true);
    expect(interpreted.overflowWordings).toEqual(['blur it slightly']);

    const reply = describeCreativeAssignmentDraftReplyV1({
      text: nineDistinct.join(' and '),
      before: EMPTY,
      after: interpreted.graph,
      overflow: interpreted.overflowWordings,
    });
    expect(reply).toMatchObject({ kind: 'draft' });
    expect(reply?.text).toContain('Applied ');
    expect(reply?.text).toContain('left out “blur it slightly”.');

    expect(describeCreativeAssignmentClauseBudgetHintV1('Warmer, +48 %')).toEqual({
      kind: 'hint',
      reason: 'already-there',
      text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.keptEarlierDraft('Warmer, +48 %'),
    });
    expect(describeCreativeAssignmentClauseBudgetHintV1(null)).toEqual({
      kind: 'hint',
      reason: 'already-there',
      text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nothingNewApplied,
    });
  });
});
