import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import {
  CHECKPOINT_STATUS_COPY,
  RECEIPT_FEEDBACK_COPY,
  STATUS_COPY,
  candidateOpacityAppliedMessage,
  type CheckpointStatusCodeV1,
} from './copy';

/**
 * IMP31 item 12. These sentences spent their whole life as literals inside
 * `AgentRunWorkspace.tsx`, which is why they were the worst-written copy on the
 * surface: no copy owner could reach them, and three of them existed as
 * hand-copies that any rewrite would have silently desynchronised.
 *
 * Lifting them fixes the present. The guard below is what stops it recurring —
 * the same reasoning item 1 records about its build-time class guard. It
 * fails on a re-hardcoded sentence and on a table key nothing renders.
 */
const WORKSPACE_SOURCE = readFileSync(
  new URL('../AgentRunWorkspace.tsx', import.meta.url),
  'utf8',
);

const AGENT_RUN_ROOT = join(import.meta.dirname, '..');
const EXTRACTED_PRESENTATION_ROOTS = [
  'workspace',
  'ghost',
  'hooks',
  'plan',
  'proposal',
  'provider',
  'repair',
  'run',
].map((directory) => join(AGENT_RUN_ROOT, directory));

// IMP61D: workspace logic extracts into `.ts` hooks and pure modules, so both
// halves of this guard must see `.ts` as well as `.tsx` — a call site moved
// into a `.ts` hook must not read as dead copy, and a literal hardcoded there
// must not become invisible.
const productionSourceEntries = (
  root: string,
): { path: string; source: string }[] => {
  const sources: { path: string; source: string }[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) sources.push(...productionSourceEntries(path));
    else if (/\.tsx?$/u.test(entry.name) && !/\.test\.tsx?$/u.test(entry.name))
      sources.push({
        path: relative(import.meta.dirname, path),
        source: readFileSync(path, 'utf8'),
      });
  }
  return sources;
};

// Dead-copy reachability follows presentation code out of the parent. The
// inline-literal policy below scans the same union: since IMP61D the
// checkpoint/receipt status setters are owned by the workspace state machine
// *and* the modules extracted from it, so a hardcoded sentence anywhere in
// that union is the defect returning.
const AGENT_RUN_PRESENTATION_SOURCES = [
  { path: '../AgentRunWorkspace.tsx', source: WORKSPACE_SOURCE },
  ...EXTRACTED_PRESENTATION_ROOTS.flatMap((root) =>
    productionSourceEntries(root),
  ).filter(({ path }) => path !== 'copy.ts'),
];

const CHECKPOINT_STATUS_CODES = Object.keys(
  CHECKPOINT_STATUS_COPY,
) as CheckpointStatusCodeV1[];

/**
 * Whether presentation code actually evaluates `TABLE['code']`, matching any
 * quote style and surviving a legitimate move into a `.ts` helper.
 *
 * Parse the source instead of searching a concatenated blob: comments, the
 * table declaration in `copy.ts`, and unrelated prose must never make dead
 * copy look reachable. The path-bearing source union remains the class-B/C
 * boundary, so an extracted call site is admitted without losing locality.
 */
// These sources are read afresh for each isolated test file. Reuse only their
// syntax trees across the copy/setter checks; every visitor still runs unchanged.
const presentationTrees = new Map<string, { source: string; tree: ts.SourceFile }>();
const presentationTree = (path: string, source: string): ts.SourceFile => {
  const cached = presentationTrees.get(path);
  if (cached?.source === source) return cached.tree;
  const tree = ts.createSourceFile(
    path,
    source,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  presentationTrees.set(path, { source, tree });
  return tree;
};

const presentationReadsTableKey = (table: string, code: string): boolean => {
  for (const { path, source } of AGENT_RUN_PRESENTATION_SOURCES) {
    const sourceFile = presentationTree(path, source);
    let found = false;
    const visit = (node: ts.Node): void => {
      if (
        ts.isElementAccessExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === table &&
        node.argumentExpression !== undefined &&
        (ts.isStringLiteral(node.argumentExpression) ||
          ts.isNoSubstitutionTemplateLiteral(node.argumentExpression)) &&
        node.argumentExpression.text === code
      )
        found = true;
      if (!found) ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    if (found) return true;
  }
  return false;
};

/**
 * Every setter that puts a sentence in front of the operator.
 *
 * `setDecisionStatus` is the third and newest (CR4-window, north-star § 11.24):
 * decision acknowledgements moved onto their own `role="status"` line because
 * the shared one was being overwritten by the background auto-save about 20 ms
 * after Keep wrote to it. A new channel that the inline-literal guard does not
 * know about is a new place for a hardcoded sentence to live, and this table is
 * how a fourth one gets covered on the day it is added rather than at the next
 * audit.
 */
const STATUS_SETTERS: readonly string[] = [
  'setCheckpointStatus',
  'setDecisionStatus',
  'setReceiptFeedback',
];

const inlineStatusSetterCall = (
  path: string,
  source: string,
): string | null => {
  const sourceFile = presentationTree(path, source);
  let offender: string | null = null;
  const visit = (node: ts.Node): void => {
    if (
      offender === null &&
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      STATUS_SETTERS.includes(node.expression.text)
    ) {
      const value = node.arguments[0];
      // Action-bound feedback carries its sentence in message. Inspect that
      // field so identity metadata cannot hide an inline status sentence.
      const message = value && ts.isObjectLiteralExpression(value)
        ? value.properties.find((property): property is ts.PropertyAssignment => {
          if (!ts.isPropertyAssignment(property)) return false;
          const name = ts.isComputedPropertyName(property.name)
            ? property.name.expression : property.name;
          return (ts.isIdentifier(name) || ts.isStringLiteral(name))
            && name.text === 'message';
        })?.initializer
        : value;
      if (
        message !== undefined &&
        (ts.isStringLiteral(message) ||
          ts.isNoSubstitutionTemplateLiteral(message) ||
          ts.isTemplateExpression(message))
      )
        offender = node.getText(sourceFile);
    }
    if (offender === null) ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return offender;
};

describe('checkpoint status copy table', () => {
  it.each([
    "setReceiptFeedback('Inline sentence.');",
    'setReceiptFeedback(`Inline ${label}.`);',
    "setReceiptFeedback({ action, message: 'Inline sentence.' });",
    'setReceiptFeedback({ action, "message": `Inline ${label}.` });',
    "setReceiptFeedback({ action, ['message']: 'Inline sentence.' });",
  ])('detects inline feedback in the source form %s', (source) => {
    expect(inlineStatusSetterCall('receipt-policy-fixture.ts', source)).not.toBeNull();
  });

  it.each([
    'setReceiptFeedback(null);',
    "setReceiptFeedback(RECEIPT_FEEDBACK_COPY['receipt-copied']);",
    "setReceiptFeedback({ action, message: RECEIPT_FEEDBACK_COPY['receipt-copied'] });",
    "setReceiptFeedback({ action, message: clipboardErrorMessage(error, RECEIPT_FEEDBACK_COPY['receipt-copy-failed']) });",
  ])('admits reviewed feedback in the source form %s', (source) => {
    expect(inlineStatusSetterCall('receipt-policy-fixture.ts', source)).toBeNull();
  });

  it('renders every key from the workspace, so no entry is dead copy', () => {
    for (const code of CHECKPOINT_STATUS_CODES)
      expect(
        presentationReadsTableKey('CHECKPOINT_STATUS_COPY', code),
        `CHECKPOINT_STATUS_COPY[${code}] is never read by Agent Run presentation code`,
      ).toBe(true);
  });

  it('keeps Agent Run presentation code free of inline status sentences', () => {
    // Every setter in `STATUS_SETTERS` takes a table value or a helper that
    // returns one. A string literal here is the defect returning, whichever
    // form it takes — and since IMP61D the setters travel into extracted
    // modules, so every file in the presentation union is scanned, each named
    // on failure.
    for (const { path, source } of AGENT_RUN_PRESENTATION_SOURCES) {
      expect(
        inlineStatusSetterCall(path, source),
        `a status sentence was hardcoded back into ${path}`,
      ).toBeNull();
    }
  });

  it('writes each code a distinct, complete sentence', () => {
    const sentences = CHECKPOINT_STATUS_CODES.map(
      (code) => CHECKPOINT_STATUS_COPY[code],
    );
    // Identical prose on two codes is how a surface loses the distinction the
    // codes exist to carry — the failure ADR 0026's copy test guards for.
    expect(new Set(sentences).size).toBe(sentences.length);
    for (const code of CHECKPOINT_STATUS_CODES) {
      const sentence = CHECKPOINT_STATUS_COPY[code];
      // In-progress copy takes the Unicode ellipsis; everything else is a
      // standalone sentence and ends with a period (AGENTS.md §Copy
      // conventions). Neither may be the de-hyphenated code.
      expect(sentence.endsWith('.') || sentence.endsWith('…')).toBe(true);
      expect(sentence).not.toContain('...');
      expect(sentence).not.toBe(code.replace(/[_-]/g, ' '));
      expect(sentence.length).toBeGreaterThan(code.length);
    }
  });

  it('scans every setter that is fed from these tables, so no channel escapes it', () => {
    /*
      The guard above is only as wide as `STATUS_SETTERS`, and the list is only
      true if it matches the surface. The definition that keeps it true is
      usage: a setter that is handed a sentence OUT of one of these tables is,
      by that fact, a channel these tables' policy governs — so it must also be
      one the inline-literal scan covers. `setDecisionStatus` is exactly that
      shape and escaped the scan for a whole landing (north-star § 11.24), and a
      fourth channel would escape it the same way.

      Deliberately narrower than "every `set…Status`": the Agent Run surface
      also has three components with their OWN local `status` string
      (`AgentCandidateContactSheet`, `AgentOutputWorkspace`,
      `AgentExportRequestCard`), fed from neither table. The export card uses
      AGENT_EXPORT_REQUEST_PREPARING_COPY initially and inline sentences for
      later local phases. Expanding this scan to those components changes its
      copy-ownership contract.
    */
    const fedFromTheseTables = new Set<string>();
    for (const { path, source } of AGENT_RUN_PRESENTATION_SOURCES) {
      const file = presentationTree(path, source);
      const visit = (node: ts.Node): void => {
        if (
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          /^set[A-Z]/u.test(node.expression.text) &&
          node.arguments.some((argument) =>
            /\b(?:CHECKPOINT_STATUS_COPY|RECEIPT_FEEDBACK_COPY)\b/u.test(
              argument.getText(file),
            ),
          )
        )
          fedFromTheseTables.add(node.expression.text);
        ts.forEachChild(node, visit);
      };
      visit(file);
    }
    expect(fedFromTheseTables.size).toBeGreaterThan(0);
    for (const setter of fedFromTheseTables)
      expect(
        STATUS_SETTERS,
        `${setter} is handed a sentence from these tables and is not scanned for inline ones`,
      ).toContain(setter);
  });

  it("stays disjoint from the run protocol's STATUS_COPY vocabulary", () => {
    // The two tables address different elements and, more importantly,
    // STATUS_COPY's key set is pinned to closed protocol enums by
    // copy.repair.policy.test.ts (which enumerates keys by prefix). Merging
    // these codes in would break that pinning and expose them to the
    // kebab-flattening fallback in `statusMessage`.
    for (const code of CHECKPOINT_STATUS_CODES)
      expect(STATUS_COPY[code]).toBeUndefined();
  });

  it('never claims a document was restored when the revert was not checked', () => {
    // The single most important distinction on this surface: a revert whose
    // history fences held versus one whose did not. The unchecked case must
    // report uncertainty, not restoration.
    const unverified = CHECKPOINT_STATUS_COPY['revert-unverified'];
    expect(unverified).toMatch(/uncertain/i);
    expect(unverified).toMatch(/could not prove/i);
    expect(unverified).toMatch(/History/);
    expect(unverified).not.toMatch(/back where it was|was put back|restored/i);

    // The checked case may say so, and must also say the run stays open and
    // what the person does next — the refund rests on that proof.
    const undone = CHECKPOINT_STATUS_COPY['repair-attempt-undone'];
    expect(undone).toMatch(/checked against History/);
    expect(undone).toMatch(/edit allowance was returned/);
    expect(undone).toMatch(/still open/);
    expect(undone).toMatch(/consent/);
  });

  it('says a blocked revert changed nothing rather than describing the block alone', () => {
    for (const code of [
      'revert-unavailable-history-moved',
      'deferred-undo-unavailable-history-moved',
    ] as const)
      expect(CHECKPOINT_STATUS_COPY[code]).toMatch(/^Nothing was undone\./);
  });

  it('keeps the redacted resume honest about what did not come back', () => {
    const resumed = CHECKPOINT_STATUS_COPY['checkpoint-resumed-redacted'];
    expect(resumed).toMatch(/redacted/);
    expect(resumed).toMatch(/no goal text/);
    expect(resumed).toMatch(/no proposal/);
    expect(resumed).toMatch(/no permission to change anything/);
  });

  it('keeps the goal-restoring resume equally honest: a draft came back, never the run', () => {
    // AX9 (ADR 0058 clause 1). On this path the person's own goal text does
    // come back — so `/no goal text/` would be a lie here and lives only on
    // the redacted sibling above — but everything else that did not come back
    // must still be named, and the sentence may never read as a continuation.
    const withGoal = CHECKPOINT_STATUS_COPY['checkpoint-resumed-with-goal'];
    expect(withGoal).toMatch(/no proposal/);
    expect(withGoal).toMatch(/no permission to change anything/);
    expect(withGoal).toMatch(/saved on this device/);
    expect(withGoal).toMatch(/new exact source preview/);
    expect(withGoal).toMatch(/consent/);
    expect(withGoal).not.toMatch(/resumed the run|picked up where|continued the run/i);
  });

  it('does not promise the export reached the disk', () => {
    const requested = CHECKPOINT_STATUS_COPY['export-download-requested'];
    expect(requested).toMatch(/browser/i);
    expect(requested).toMatch(/confirm it saved/i);
    expect(requested).not.toMatch(/\bsaved to\b|downloaded to/i);
    const uncertain = CHECKPOINT_STATUS_COPY['export-download-uncertain'];
    expect(uncertain).toMatch(/could not be confirmed/i);
    expect(uncertain).toMatch(/browser.*downloads/i);
    expect(uncertain).toMatch(/no automatic retry/i);
    expect(uncertain).not.toMatch(/handed to|\bsaved to\b|downloaded to/i);
  });

  it('does not deny completed encoding when an export request is rejected', () => {
    const rejected = CHECKPOINT_STATUS_COPY['export-request-removed'];
    expect(rejected).toMatch(/no download was requested/i);
    expect(rejected).not.toMatch(/nothing was prepared/i);
  });
});

describe('candidateOpacityAppliedMessage', () => {
  it('states the resulting opacity as a whole percent and offers Undo', () => {
    expect(candidateOpacityAppliedMessage(0.7)).toBe(
      'Set the active layer to 70% opacity. That is one local edit, and Undo is available.',
    );
    // 0.855 is the case a naive truncation gets wrong.
    expect(candidateOpacityAppliedMessage(0.855)).toContain('86% opacity');
    expect(candidateOpacityAppliedMessage(1)).toContain('100% opacity');
  });
});

describe('receipt feedback copy table', () => {
  it('holds the closed wording contract AgentRunHistoryPanel still hand-copies', () => {
    expect(Object.keys(RECEIPT_FEEDBACK_COPY).sort()).toEqual([
      'receipt-copied',
      'receipt-copy-failed',
      'receipt-download-failed',
      'receipt-download-requested',
    ]);
    expect(RECEIPT_FEEDBACK_COPY['receipt-copied']).toMatch(
      /^Run receipt copied locally\.$/u,
    );
    expect(RECEIPT_FEEDBACK_COPY['receipt-copy-failed']).toMatch(
      /^Could not copy the run receipt\. You can download it instead\.$/u,
    );
    expect(RECEIPT_FEEDBACK_COPY['receipt-download-requested']).toMatch(
      /^Run receipt download requested\. Confirm it saved\.$/u,
    );
    expect(RECEIPT_FEEDBACK_COPY['receipt-download-failed']).toMatch(
      /^Could not download the run receipt\.$/u,
    );
  });

  it('is read from the workspace rather than inlined', () => {
    for (const code of Object.keys(RECEIPT_FEEDBACK_COPY))
      expect(
        presentationReadsTableKey('RECEIPT_FEEDBACK_COPY', code),
        `RECEIPT_FEEDBACK_COPY[${code}] is never read by Agent Run presentation code`,
      ).toBe(true);
  });
});
