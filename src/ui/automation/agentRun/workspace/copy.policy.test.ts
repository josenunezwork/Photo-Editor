import { readFileSync } from 'node:fs';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import {
  AGENT_CANVAS_REPLY_APPROVE_COPY,
  AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY,
  AGENT_CANVAS_REPLY_PLAN_APPROVE_COPY,
  AGENT_CANVAS_REPLY_VERB_CANCEL_COPY,
  AGENT_CANVAS_REPLY_VERB_KEEP_COPY,
  AGENT_CANVAS_REPLY_VERB_PUT_BACK_COPY,
  AGENT_CRITIC_ADVISORY_COPY,
  AGENT_CRITIC_CHECKS_UNAVAILABLE_COPY,
  AGENT_CRITIC_FRAME_SUGGESTIONS_REGION_COPY,
  AGENT_CRITIC_NO_ALTERNATIVE_COPY,
  AGENT_INSTANT_FRAME_THUMBNAIL_UNAVAILABLE_V1,
  AGENT_INSTANT_HAND_BOUNDARY_COPY_V1,
  CRITIC_VOICE_COPY_V1,
  STATUS_COPY,
  agentCriticChecksNotMeasuredCopyV1,
  agentInstantRewindConfirmationCopyV1,
  statusMessage,
  AGENT_LOCAL_PLANNER_REFUSAL_STATUS_COPY,
  localPlannerRefusalExplanation,
} from './copy';
import {
  AGENT_LOCAL_PLANNER_REFUSAL_CODES,
  AGENT_LOCAL_PLANNER_REFUSAL_COPY,
} from '@/lib/automation/agent/local/agentLocalPlanner';

/**
 * IMP18 lane F review fix. `statusMessage` falls through to
 * `code.replace(/[_-]/g, " ")`, so a code with no `STATUS_COPY` entry renders
 * in the run status banner and the receipt tail as a de-hyphenated machine
 * code. These four codes are the entire user-facing signal ADR 0014 produces —
 * including the one that stands in for "the policy required this review" — so
 * a missing entry is a silently broken feature, not a cosmetic gap.
 */
const ADR_0014_STATUS_CODES = [
  'agent-operation-policy-review-required',
  'agent-operation-policy-unreadable',
  'agent-operation-policy-blocked',
  'repeated-policy-blocked-proposal',
] as const;

describe('ADR 0014 operation-policy status copy', () => {
  it('gives every policy status code real prose rather than the de-hyphenated fallback', () => {
    for (const code of ADR_0014_STATUS_CODES) {
      const message = statusMessage(code);
      expect(STATUS_COPY[code]).toBeTruthy();
      expect(message).not.toBe(code.replace(/[_-]/g, ' '));
      // A standalone sentence shown on its own ends with a period (AGENTS.md
      // §Copy conventions).
      expect(message.endsWith('.')).toBe(true);
      expect(message.length).toBeGreaterThan(code.length);
    }
  });

  it('names the policy as the reason, so a live session grant never reads as having silently failed', () => {
    expect(statusMessage('agent-operation-policy-review-required')).toMatch(
      /Agent Operation Policy/,
    );
    expect(statusMessage('agent-operation-policy-review-required')).toMatch(
      /deferred/,
    );
    // A block is not a mutation: the copy says so in words.
    expect(statusMessage('agent-operation-policy-blocked')).toMatch(
      /no budget was used/i,
    );
    // The degraded read blocks nothing and rewrites nothing.
    expect(statusMessage('agent-operation-policy-unreadable')).toMatch(
      /nothing is blocked/i,
    );
    expect(statusMessage('agent-operation-policy-unreadable')).toMatch(
      /left untouched/i,
    );
  });
});

describe('IMP61E provider-cliff status copy', () => {
  it('gives the plan declaration cap real operator-facing prose', () => {
    const code = 'agent-plan-declaration-capped';
    const message = statusMessage(code);

    expect(STATUS_COPY[code]).toBeTruthy();
    expect(message).not.toBe(code.replace(/[_-]/g, ' '));
    expect(message).toMatch(/Plan Mode is unavailable for this build/);
    expect(message).toMatch(/ordinary review settings and budgets/);
    expect(message).toMatch(/did not change the document/);
    expect(message).not.toMatch(/one at a time/);
    expect(message.endsWith('.')).toBe(true);
    expect(message.length).toBeGreaterThan(code.length);
  });

  it('makes a rate-limited stop actionable without promising a retry', () => {
    const message = statusMessage('rate-limited');

    expect(message).toMatch(
      /^This request did not change the document\. It was rate-limited/,
    );
    expect(message).toMatch(/run stopped/);
    expect(message).toMatch(/no further request will be made automatically/);
    expect(message).toMatch(/check the selected provider or service limits/i);
    expect(message).toMatch(
      /prepare a new exact preview when you are ready to try again/,
    );
    expect(message).not.toMatch(/provider is rate-limited/i);
    expect(message).not.toMatch(
      /\b(?:right now|temporary|temporarily|transient|wait a little|wait a moment)\b/i,
    );
    expect(message).not.toMatch(/(?:continue|resume) (?:this|the) run/i);
    expect(message).not.toMatch(/will (?:automatically )?retry/i);
    expect(message.endsWith('.')).toBe(true);
  });
});

describe('local planner status copy', () => {
  it('maps the no-safe-action refusal telemetry code to the existing operator-facing sentence', () => {
    const code = 'local-planner-no-safe-action';
    const expected = STATUS_COPY['local-agent-no-safe-action'];

    expect(statusMessage('local-agent-no-safe-action')).toBe(expected);
    expect(statusMessage(code)).toBe(expected);
    expect(statusMessage(code, { runSource: 'local-planner' })).toBe(expected);
    expect(expected).not.toBe(code.replace(/[_-]/g, ' '));
  });

  it('keeps a local refusal status compact instead of exposing its telemetry code', () => {
    expect(statusMessage('local-planner-goal-unmatched')).toBe(
      AGENT_LOCAL_PLANNER_REFUSAL_STATUS_COPY,
    );
  });

  it('resolves every closed local refusal exactly and rejects lookalike suffixes', () => {
    for (const reasonCode of AGENT_LOCAL_PLANNER_REFUSAL_CODES)
      expect(localPlannerRefusalExplanation(`local-planner-${reasonCode}`)).toBe(
        AGENT_LOCAL_PLANNER_REFUSAL_COPY[reasonCode],
      );

    for (const statusCode of [
      '',
      'local-planner-',
      'local-planner-goal',
      'local-planner-constructor',
      'local-planner-__proto__',
      'local-planner-toString',
      'local-planner-refused',
      'local-planner-turn-requested',
      'local-planner-future-refusal',
      'provider-turn-requested',
    ])
      expect(localPlannerRefusalExplanation(statusCode)).toBeNull();
  });

  it('keeps explicit no-safe-action status copy ahead of the generic refusal summary', () => {
    expect(statusMessage('local-planner-no-safe-action')).toBe(
      STATUS_COPY['local-agent-no-safe-action'],
    );
  });

  it('keeps unknown local-prefixed statuses on the existing fallback path', () => {
    expect(statusMessage('local-planner-refused')).toBe(
      STATUS_COPY['local-planner-refused'],
    );
    expect(statusMessage('local-planner-future-refusal')).toBe(
      'local planner future refusal',
    );
  });
});

/* ────────────────────────────────────────────────────────────────────────────
   The Canvas Reply program's final copy pass (orchestrator RENAME lane,
   2026-09-04; north-star § 11 item 11).

   Nine lanes wrote into four sections of `copy.ts` — cr1's chip host, cr3's
   strength handle, cr4's run history and rewind, and cr4 Half A's Instant
   posture — each verifying its own strings and none of them looking across the
   set. The checks below are the ones that only make sense over the WHOLE set:
   the shared verb table, the section map that says where a lane's copy goes,
   and the conventions AGENTS.md § Copy conventions binds every user-facing
   string to. They are deliberately derived from `copy.ts` itself rather than
   from a list restated here — a constant a later lane appends to one of these
   sections is covered the moment it lands, which is the only way a "final pass"
   stays final.
   ──────────────────────────────────────────────────────────────────────────── */

const COPY_SOURCE_PATH = new URL('./copy.ts', import.meta.url);
const COPY_SOURCE = readFileSync(COPY_SOURCE_PATH, 'utf8');
const COPY_LINES = COPY_SOURCE.split('\n');

/**
 * Which lines sit inside a block comment, read from the parse tree rather than
 * string-matched: `copy.ts` is a file of prose, and its sentences contain the
 * very characters a hand-rolled scan would trip over. Section banners live
 * between top-level declarations, so every one of them is either its own line
 * or part of the leading trivia of the declaration that follows — which is
 * exactly what this enumerates.
 *
 * It exists so a "banner" written into the middle of a doc comment is
 * recognised for what it is: a line that reads like a section header, navigates
 * like one, and is not one.
 */
const IN_BLOCK_COMMENT: ReadonlySet<number> = (() => {
  const file = ts.createSourceFile(
    'copy.ts',
    COPY_SOURCE,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const inside = new Set<number>();
  for (const node of [...file.statements, file.endOfFileToken])
    for (const range of ts.getLeadingCommentRanges(COPY_SOURCE, node.getFullStart()) ?? []) {
      if (range.kind !== ts.SyntaxKind.MultiLineCommentTrivia) continue;
      const first = file.getLineAndCharacterOfPosition(range.pos).line;
      const last = file.getLineAndCharacterOfPosition(range.end).line;
      for (let line = first; line <= last; line += 1) inside.add(line);
    }
  return inside;
})();

/** The eight ADR 0068 section banners, as the file actually carries them. */
const SECTION_BANNERS = COPY_LINES.flatMap((line, index) => {
  const match = /^\/\/ ── (\d+)\. (.+) ──$/u.exec(line);
  return match === null || IN_BLOCK_COMMENT.has(index)
    ? []
    : [{ line: index + 1, number: Number(match[1]), title: match[2] }];
});

/** The sections this program's nine lanes own. */
const PROGRAM_SECTIONS = [4, 5, 6, 8, 9] as const;

const sectionOf = (line: number): number => {
  let current = 0;
  for (const banner of SECTION_BANNERS) if (banner.line <= line) current = banner.number;
  return current;
};

/**
 * Every exported constant declared in the program's sections, as name/value
 * pairs — plain string constants and the string values of `Object.freeze`d
 * tables alike. Parsed, so a sentence quoted in a comment is not a constant and
 * a constant is not missed because its declaration wraps.
 */
const PROGRAM_COPY: readonly { readonly name: string; readonly value: string }[] =
  (() => {
    const file = ts.createSourceFile(
      'copy.ts',
      COPY_SOURCE,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    const collected: { name: string; value: string }[] = [];
    const lineOf = (node: ts.Node): number =>
      file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
    const stringValue = (node: ts.Node): string | null =>
      ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)
        ? node.text
        : null;
    for (const statement of file.statements) {
      if (
        !ts.isVariableStatement(statement) ||
        !statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
      )
        continue;
      if (!PROGRAM_SECTIONS.includes(sectionOf(lineOf(statement)) as 4)) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || declaration.initializer === undefined)
          continue;
        const name = declaration.name.text;
        const direct = stringValue(declaration.initializer);
        if (direct !== null) {
          collected.push({ name, value: direct });
          continue;
        }
        // `Object.freeze({ code: 'sentence', … })` — one entry per sentence, so
        // a table's rows are held to the same conventions as a bare constant.
        const frozen = ts.isCallExpression(declaration.initializer)
          ? declaration.initializer.arguments[0]
          : declaration.initializer;
        if (frozen === undefined || !ts.isObjectLiteralExpression(frozen)) continue;
        for (const property of frozen.properties) {
          if (!ts.isPropertyAssignment(property)) continue;
          const value = stringValue(property.initializer);
          const key = ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)
            ? property.name.text
            : null;
          if (value !== null && key !== null)
            collected.push({ name: `${name}[${key}]`, value });
        }
      }
    }
    return collected;
  })();

/**
 * Deliberate collisions in the set, named here so the distinctness rule below
 * can be exact rather than absent. OAS M6 (decision 18) retired the only one
 * there was: the Instant exit's control label used to BE the Ask posture's
 * name, and both are gone — the exit is now the pace control itself. Every
 * repeated sentence in this program is a lane having written a second source
 * for a string that already had one, so the list is empty until a twin is
 * argued for here.
 */
const DELIBERATE_TWINS: readonly (readonly [string, string])[] = [];

describe('Canvas Reply — the ADR 0068 section map over copy.ts', () => {
  it('carries every banner at top level, so the map is navigable and no doc comment swallows one', () => {
    // SIX of the eight landed INSIDE the doc comment that follows them, which
    // left `AGENT_CANVAS_REPLY_DETAIL_COPY`'s comment opening on a section
    // title and its "The sentence above" pointing at that title rather than at
    // the constant it means. Grep found them; only a parse tree can prove they
    // are gone, because the buried line and the real one are the same
    // characters in the same column. A banner that is not a top-level line is
    // not a banner.
    expect(SECTION_BANNERS.map((banner) => banner.number)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
  });

  it('lists each banner in the SECTION MAP header, in the same order and words', () => {
    const header = COPY_SOURCE.slice(0, COPY_SOURCE.indexOf('// ── 1.'));
    for (const banner of SECTION_BANNERS)
      expect(
        header,
        `section ${banner.number.toString()} is not listed in the SECTION MAP header`,
      ).toContain(`${banner.number.toString()}. ${banner.title}`);
  });

  it('puts every program constant inside one of the four sections the program owns', () => {
    expect(PROGRAM_COPY.length).toBeGreaterThan(50);
    for (const section of PROGRAM_SECTIONS)
      expect(
        SECTION_BANNERS.some((banner) => banner.number === section),
        `section ${section.toString()} has no banner`,
      ).toBe(true);
  });
});

describe('Canvas Reply — the program-wide copy conventions', () => {
  it('uses the Unicode ellipsis and curly quotes, never their ASCII stand-ins', () => {
    for (const { name, value } of PROGRAM_COPY) {
      // Codes and ids are not prose; only sentences and labels are held here.
      if (!value.includes(' ')) continue;
      expect(value, `${name} uses three ASCII dots`).not.toContain('...');
      expect(value, `${name} uses a straight double quote`).not.toContain('"');
      expect(value, `${name} uses a straight apostrophe`).not.toContain("'");
    }
  });

  it('ends every multi-sentence string with terminal punctuation', () => {
    for (const { name, value } of PROGRAM_COPY) {
      // A label is a fragment and takes no period; a string that already
      // contains a sentence boundary is prose and must finish as prose.
      if (!/[.?!] [A-Z]/u.test(value)) continue;
      expect(
        /[.?!…]$/u.test(value),
        `${name} runs to more than one sentence and stops without terminal punctuation`,
      ).toBe(true);
    }
  });

  it('writes each sentence once, so no two lanes own the same words', () => {
    const byValue = new Map<string, string[]>();
    for (const { name, value } of PROGRAM_COPY)
      byValue.set(value, [...(byValue.get(value) ?? []), name]);
    for (const [value, names] of byValue) {
      if (names.length === 1) continue;
      const twin = DELIBERATE_TWINS.find(
        (pair) => pair.every((member) => names.includes(member)) && names.length === 2,
      );
      expect(
        twin,
        `${names.join(' and ')} both say ${JSON.stringify(value)}; one of them is a second source for a string that already had one`,
      ).toBeDefined();
    }
  });
});

describe('Canvas Reply — the shared verb table', () => {
  it('fixes one string per action class, so nine lanes cannot invent nine words', () => {
    // CR1 § 3.6 states this rule in `copy.ts` and no test held it. The pre-commit
    // verb is Approve everywhere; Keep is the post-commit verdict; Cancel and
    // Put Back are reserved for CR5 and CR9. The value here is the exactness:
    // a lane that relabels one of these has to change this line.
    expect(AGENT_CANVAS_REPLY_APPROVE_COPY).toBe('Approve');
    expect(AGENT_CANVAS_REPLY_PLAN_APPROVE_COPY).toBe('Approve Plan');
    expect(AGENT_CANVAS_REPLY_VERB_KEEP_COPY).toBe('Keep');
    expect(AGENT_CANVAS_REPLY_VERB_CANCEL_COPY).toBe('Cancel');
    expect(AGENT_CANVAS_REPLY_VERB_PUT_BACK_COPY).toBe('Put Back');
    expect(AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY).toBe('Back to Review');
  });

  it('gives no other program constant one of those words as its whole value', () => {
    const verbs = new Map<string, string>([
      [AGENT_CANVAS_REPLY_APPROVE_COPY, 'AGENT_CANVAS_REPLY_APPROVE_COPY'],
      [AGENT_CANVAS_REPLY_PLAN_APPROVE_COPY, 'AGENT_CANVAS_REPLY_PLAN_APPROVE_COPY'],
      [AGENT_CANVAS_REPLY_VERB_KEEP_COPY, 'AGENT_CANVAS_REPLY_VERB_KEEP_COPY'],
      [AGENT_CANVAS_REPLY_VERB_CANCEL_COPY, 'AGENT_CANVAS_REPLY_VERB_CANCEL_COPY'],
      [AGENT_CANVAS_REPLY_VERB_PUT_BACK_COPY, 'AGENT_CANVAS_REPLY_VERB_PUT_BACK_COPY'],
      [AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY, 'AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY'],
    ]);
    for (const { name, value } of PROGRAM_COPY) {
      const owner = verbs.get(value);
      if (owner === undefined) continue;
      expect(
        name,
        `${name} is a second declaration of the verb ${owner} already owns`,
      ).toBe(owner);
    }
  });
});

describe('Canvas Reply — CR4 § 3.12, the three rules the reversal copy states about itself', () => {
  const REVERSAL_SECTION = 6;
  const reversalCopy = PROGRAM_COPY.filter(({ name }) =>
    COPY_LINES.some(
      (line, index) =>
        sectionOf(index + 1) === REVERSAL_SECTION &&
        line.includes(`export const ${name.split('[')[0] ?? name} `),
    ),
  );

  it('never borrows the name of native Undo for an agent-scoped rewind', () => {
    expect(reversalCopy.length).toBeGreaterThan(0);
    for (const { name, value } of reversalCopy)
      expect(
        value,
        `${name} names the editor-wide command; an agent rewind has a different scope`,
      ).not.toMatch(/\bUndo\b/u);
    // The confirmation the second press answers is built by a template, so it
    // is asserted by value rather than by the scan above.
    expect(agentInstantRewindConfirmationCopyV1(2, 'Before this window')).not.toMatch(
      /\bUndo\b/u,
    );
    expect(agentInstantRewindConfirmationCopyV1(2, 'Before this window')).toContain(
      'Redo',
    );
  });

  it('says a missing preview is missing rather than showing a neighbour', () => {
    expect(AGENT_INSTANT_FRAME_THUMBNAIL_UNAVAILABLE_V1).toMatch(/unavailable/i);
    expect(AGENT_INSTANT_FRAME_THUMBNAIL_UNAVAILABLE_V1).not.toMatch(/nearest|closest|instead/i);
  });

  it('states the hand boundary in the frame label, before the press and not after it', () => {
    expect(AGENT_INSTANT_HAND_BOUNDARY_COPY_V1).toMatch(/rewind ends here/);
    expect(AGENT_INSTANT_HAND_BOUNDARY_COPY_V1).toMatch(/History is still available/);
  });
});

describe('Canvas Reply — CR8 § 3.1, the closed critic voice table', () => {
  it('is keyed by the shipped critic codes and by nothing else', () => {
    // The table's TYPE makes it exhaustive over the evaluator's closed union, so
    // this asserts the other half: that no key was added by hand beside them.
    const keys = Object.keys(CRITIC_VOICE_COPY_V1);
    expect(keys).toHaveLength(8);
    expect(new Set(keys).size).toBe(8);
    for (const key of keys) expect(key, key).toMatch(/^[a-z]+(-[a-z]+)+$/u);
  });

  it('holds one label and one stance word per row, and nothing else', () => {
    for (const [code, voice] of Object.entries(CRITIC_VOICE_COPY_V1)) {
      expect(Object.keys(voice).sort(), code).toEqual(['label', 'stance']);
      // A label is a fragment and takes no period; a stance is a one-word
      // sentence and takes one. Neither carries a number, a percentage, or a
      // unit — every figure in a rendered voice is the evaluator's.
      expect(voice.label, code).not.toMatch(/[.…%\d]/u);
      expect(voice.stance, code).toMatch(/^[A-Z][a-z]+\.$/u);
    }
  });

  it('says nothing about whether the photograph is any good', () => {
    // The evaluator's own lexicon, widened by §3.1's four extra words. The
    // voices sit one line away from a measurement, which is exactly where
    // "safe" or "all clear" would be read as a verdict on the picture.
    const taste =
      /\b(better|worse|good|bad|improved|degraded|quality|beautiful|ugly|looks|safe|pass|all clear)\b/iu;
    for (const [code, voice] of Object.entries(CRITIC_VOICE_COPY_V1)) {
      expect(voice.label, code).not.toMatch(taste);
      expect(voice.stance, code).not.toMatch(taste);
    }
    expect(AGENT_CRITIC_NO_ALTERNATIVE_COPY).not.toMatch(taste);
    expect(AGENT_CRITIC_CHECKS_UNAVAILABLE_COPY).not.toMatch(taste);
    expect(AGENT_CRITIC_ADVISORY_COPY).not.toMatch(taste);
  });

  it('uses no stance word the program already owns as an action verb', () => {
    // north-star §11 item 3 retires "Restore" outright, and a stance word that
    // matched Approve, Keep, Cancel, Back to Review or Put Back would read as
    // an offered action rather than as a reading of the pixels.
    const verbs = new Set([
      AGENT_CANVAS_REPLY_APPROVE_COPY,
      AGENT_CANVAS_REPLY_VERB_KEEP_COPY,
      AGENT_CANVAS_REPLY_VERB_CANCEL_COPY,
      AGENT_CANVAS_REPLY_VERB_PUT_BACK_COPY,
      AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY,
      'Restore',
    ]);
    for (const voice of Object.values(CRITIC_VOICE_COPY_V1)) {
      expect(verbs.has(voice.stance.replace(/\.$/u, '')), voice.stance).toBe(false);
    }
    expect(COPY_SOURCE).not.toMatch(/'Restore'/u);
  });

  it('keeps the critic word for missing evidence distinct from the outcome badge’s', () => {
    // "not measured" belongs to a critic that had no evidence; "Not verifiable"
    // belongs to `OutcomeVerdictBadge` and means an expectation could not be
    // graded. CR8 adds the first and does not touch the second (§1.10).
    expect(AGENT_CRITIC_CHECKS_UNAVAILABLE_COPY).toMatch(/not measured/u);
    expect(AGENT_CRITIC_CHECKS_UNAVAILABLE_COPY).not.toMatch(/Not verifiable/u);
    expect(agentCriticChecksNotMeasuredCopyV1(2)).toMatch(/not measured/u);
    expect(agentCriticChecksNotMeasuredCopyV1(2)).not.toMatch(/Not verifiable/u);
  });

  it('names the suggestions region without claiming an edit happened', () => {
    expect(AGENT_CRITIC_FRAME_SUGGESTIONS_REGION_COPY).toBe('Frame suggestions');
    expect(AGENT_CRITIC_ADVISORY_COPY).toContain(AGENT_CANVAS_REPLY_APPROVE_COPY);
    expect(AGENT_CRITIC_ADVISORY_COPY).toMatch(/advisory/u);
  });
});
