/**
 * Container-query layout pins for the Agent Run column's grids.
 *
 * The Agent Run workspace is a RESIZABLE COLUMN, 380–640px, beside the canvas.
 * Any viewport breakpoint (`sm:` = 640px viewport) is always true whenever the
 * column exists at all, so `sm:grid-cols-2` renders a fixed two-up even at the
 * column's 380px minimum — ~166px per cell. That is the defect class that
 * shipped the Layers-panel truncations, and like that one it is invisible in
 * code review: `sm:grid-cols-2` looks perfectly responsible in a class string.
 *
 * This file pins the fix at the source level (the precedent is
 * `src/ui/panels/LayersPanel.rowWidth.test.ts`): the hand-rolled `@container`
 * rules in `src/index.css` must exist with the intended breakpoints, and the
 * two fixed components must keep using them instead of viewport breakpoints.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { AGENT_DIFF_TWO_UP_MIN_CONTAINER_PX } from '@/ui/automation/agentRun/AgentDiffViewer';

const HERE = import.meta.dirname ?? __dirname;
const INDEX_CSS = readFileSync(join(HERE, '../../../index.css'), 'utf8');

/**
 * Blank block-comment interiors so the pins below scan only real code.
 * `scripts/check-ui-contract.ts` learned this the hard way: the likeliest
 * place a banned pattern appears in prose is the comment explaining why it is
 * banned, and a guard that fires on its own documentation teaches people to
 * delete the explanation.
 */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

const DIFF_VIEWER = withoutComments(
  readFileSync(join(HERE, '../agentRun/AgentDiffViewer.tsx'), 'utf8'),
);
const CONTACT_SHEET = withoutComments(
  readFileSync(join(HERE, '../agentRun/AgentCandidateContactSheet.tsx'), 'utf8'),
);
// AX33: the two decision-bearing surfaces whose evidence pairs and Keep/Undo
// consent pair used the banned viewport idiom until 2026-08-27. Both render
// inside the same 380–640px column (or the ~323px sheet at a 375px viewport),
// so the defect class in the header applied to them verbatim.
const DEFERRED_REVIEW = withoutComments(
  readFileSync(join(HERE, '../agentRun/workspace/DeferredMilestoneReview.tsx'), 'utf8'),
);
const CONVERSATION_THREAD = withoutComments(
  readFileSync(join(HERE, '../agentRun/AgentConversationThread.tsx'), 'utf8'),
);

/** The `grid-template-columns` value a class receives at one container width. */
function containerRule(className: string, minWidthPx: number): string {
  const pattern = new RegExp(
    String.raw`@container \(min-width: ${minWidthPx}px\) \{\s*\.${className} \{\s*grid-template-columns: ([^;]+);`,
  );
  const match = pattern.exec(INDEX_CSS);
  expect(
    match,
    `.${className} has a @container (min-width: ${minWidthPx}px) grid-template-columns rule`,
  ).not.toBeNull();
  return (match as RegExpExecArray)[1];
}

describe('the container-query helpers in src/index.css', () => {
  it('declares .cq-inline as an inline-size container', () => {
    // Without this declaration every @container rule below silently never
    // matches — the grids would be single-column at every width.
    expect(INDEX_CSS).toMatch(/\.cq-inline \{\s*container-type: inline-size;/);
  });

  it('goes two-up for the evidence pair only at ≥480px of container width', () => {
    expect(containerRule('cq-grid-pair', 480)).toBe('repeat(2, minmax(0, 1fr))');
    // Below the breakpoint no rule fires and the grid stays stacked; a
    // stacked default needs no CSS, so its absence IS the assertion:
    expect(INDEX_CSS.match(/\.cq-grid-pair/g)).toHaveLength(1);
  });

  it('steps the thumbnail rail 1 → 2 → 3 columns at 480px and 720px', () => {
    expect(containerRule('cq-grid-thumbs', 480)).toBe('repeat(2, minmax(0, 1fr))');
    expect(containerRule('cq-grid-thumbs', 720)).toBe('repeat(3, minmax(0, 1fr))');
  });

  it('keeps exact-option radios stacked at extreme zoom and three-up at 280px', () => {
    expect(containerRule('cq-grid-options', 280)).toBe(
      'repeat(3, minmax(0, 1fr))',
    );
    expect(INDEX_CSS.match(/\.cq-grid-options/g)).toHaveLength(1);
  });

  it('keeps the CSS breakpoint and the component constant the same number', () => {
    // Two constants, one meaning: if the CSS breakpoint moves, this fails
    // until AGENT_DIFF_TWO_UP_MIN_CONTAINER_PX moves with it.
    expect(containerRule('cq-grid-pair', AGENT_DIFF_TWO_UP_MIN_CONTAINER_PX)).toBe(
      'repeat(2, minmax(0, 1fr))',
    );
  });
});

describe('the fixed components stay container-driven', () => {
  it.each([
    ['AgentDiffViewer.tsx', DIFF_VIEWER],
    ['AgentCandidateContactSheet.tsx', CONTACT_SHEET],
    ['agentRun/workspace/DeferredMilestoneReview.tsx', DEFERRED_REVIEW],
    ['AgentConversationThread.tsx', CONVERSATION_THREAD],
  ])('%s never reintroduces a viewport-breakpoint column grid', (_name, source) => {
    expect(source).not.toMatch(/(?:sm|md|lg|xl|2xl):grid-cols/);
  });

  it('AgentDiffViewer marks its root cq-inline and its two-up grid cq-grid-pair', () => {
    expect(DIFF_VIEWER).toMatch(/className="cq-inline [^"]*"/);
    expect(DIFF_VIEWER).toContain('cq-grid-pair');
  });

  it('both contact sheets mark their roots cq-inline and use their dedicated rails', () => {
    expect(CONTACT_SHEET.match(/className="cq-inline /g)).toHaveLength(2);
    expect(CONTACT_SHEET.match(/cq-grid-thumbs/g)).toHaveLength(1);
    expect(CONTACT_SHEET.match(/cq-grid-options/g)).toHaveLength(1);
  });

  it('DeferredMilestoneReview marks its root cq-inline and both pairs cq-grid-pair', () => {
    // One container (the section root), two pair grids: the image fallback
    // two-up and the Keep Edit / Undo Edit consent pair. Without `cq-inline`
    // on the root the @container rule silently never matches and both grids
    // stay single-column at every width.
    expect(DEFERRED_REVIEW).toMatch(/className="cq-inline [^"]*"/);
    expect(DEFERRED_REVIEW.match(/cq-grid-pair/g)).toHaveLength(2);
  });

  it('AgentConversationThread marks its root cq-inline and its milestone pair cq-grid-pair', () => {
    expect(CONVERSATION_THREAD).toMatch(/className="cq-inline [^"]*"/);
    expect(CONVERSATION_THREAD.match(/cq-grid-pair/g)).toHaveLength(1);
  });
});
