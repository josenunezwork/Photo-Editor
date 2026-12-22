// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import { ProjectContextWhyLine } from './ProjectContextWhyLine';

afterEach(cleanup);

const CHOICE = 'Your earlier choices: Keep Size (4 photos, 2 runs). Not applied.';
const SENTENCE = 'Kept their size: you chose Keep Size for 4 photos held for size in the last 2 runs.';

const note = (over: Partial<ContextNoteV1> = {}): ContextNoteV1 => ({
  jobId: 'job-1', ordinal: 0, holdReason: 'not-separated', wouldApply: 'none',
  why: { sentence: SENTENCE, evidence: { outcome: 'keep-size', reason: 'not-separated', photos: 4, runs: 2 } },
  ...over,
});

function renderLine(entry: ContextNoteV1 | undefined, holdReason = entry?.holdReason ?? 'not-separated', needsCheck = true) {
  const { container } = render(
    <ProjectContextWhyLine documentRefId="a" holdReason={holdReason} id="why-a" indented={false} needsCheck={needsCheck} note={entry} />,
  );
  return container;
}

const why = (c: HTMLElement) => c.querySelector('[data-project-method-context-why]');

describe('ProjectContextWhyLine scene sentence', () => {

  it('renders nothing when neither line applies', () => {
    expect(why(renderLine(note({ scene: { backdrop: 'plain-light', lighting: 'even' } })))).toBeNull();
    cleanup();
    expect(why(renderLine(note({ holdReason: 'person-or-animal', scene: { backdrop: 'textured', lighting: 'dim' } })))).toBeNull();
  });

  it('shows no scene for a note about another reason, or for a photo that does not need a check', () => {
    const textured = note({ scene: { backdrop: 'textured', lighting: 'dim' } });
    expect(why(renderLine(textured, 'low-contrast'))).toBeNull();
    cleanup();
    expect(why(renderLine(textured, 'not-separated', false))).toBeNull();
    cleanup();
    expect(why(renderLine(undefined))).toBeNull();
  });

  it('renders an old note without a scene exactly as before', () => {
    // The shape main writes today for a note from before the scene class existed: no `scene` key at all.
    const old = JSON.parse(JSON.stringify(note({ holdReason: 'source-enlargement-required', wouldApply: 'keep-size' }))) as ContextNoteV1;
    expect('scene' in old).toBe(false);
    const c = renderLine(old, 'source-enlargement-required');
    expect(c.innerHTML).toBe(
      `<p aria-describedby="why-a" class="text-[12px] text-secondary" data-project-method-context-why="a">${CHOICE}`
      + `<span class="sr-only" id="why-a">${SENTENCE}</span></p>`,
    );
    cleanup();
    expect(why(renderLine(note({ wouldApply: 'none' })))).toBeNull();
  });
});
