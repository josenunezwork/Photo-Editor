/**
 * Free Transform's two exits, and the one place that decides between them.
 *
 * A transform starts by touch and, before UX7, ended only at a keyboard: Enter
 * commits, Escape cancels, and nothing in the options bar renders an action for
 * the transform tool. The touch strip in `CanvasView` cannot re-derive either
 * half — `commitQuadTransform`, `commitSetTransform` and
 * `restoreDragStartDocument` are all private to this hook — so the fork and the
 * cancel restore live here and both routes call the same two functions.
 *
 * The real gesture needs pointer capture and a canvas, so this pins the wiring
 * on source the way its sibling `transformCommitPredecessor.test.ts` does. The
 * cancel guard is the load-bearing half: every drag previews
 * live, so a cancel that skipped the restore would BAKE the transform the user
 * just abandoned.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'useCanvasInteraction.ts'),
  'utf8',
);

function commitActiveTransform(): string {
  const start = source.indexOf('const commitActiveTransform = useCallback(');
  expect(start).toBeGreaterThan(-1);
  const end = source.indexOf('const cancelActiveTransform = useCallback(', start);
  expect(end).toBeGreaterThan(start);

  return source.slice(start, end);
}

function cancelActiveTransform(): string {
  const start = source.indexOf('const cancelActiveTransform = useCallback(');
  expect(start).toBeGreaterThan(-1);
  const end = source.indexOf('const startGuideDrag', start);
  expect(end).toBeGreaterThan(start);

  return source.slice(start, end);
}

describe('Free Transform commit fork', () => {
  it('keeps both commits behind one function', () => {
    const commit = commitActiveTransform();
    expect(commit).toContain('if (draft.set) commitSetTransform(draft);');
    expect(commit).toContain('else commitQuadTransform(draft);');
  });

  it('is the only route the Enter key takes, so the strip cannot diverge from it', () => {
    const start = source.indexOf("if (event.key === 'Enter' && interaction?.type === 'transform')");
    expect(start).toBeGreaterThan(-1);
    const end = source.indexOf('\n      }', start);
    expect(end).toBeGreaterThan(start);
    const enter = source.slice(start, end);

    expect(enter).toContain('commitActiveTransform(interaction);');
    expect(enter).not.toContain('commitQuadTransform');
    expect(enter).not.toContain('commitSetTransform');
  });
});

describe('Free Transform cancel', () => {
  it('replays the pre-drag document before it lets go', () => {
    const cancel = cancelActiveTransform();
    const restore = cancel.indexOf('restoreDragStartDocument(draft.before)');
    const clear = cancel.indexOf('setInteraction(null)');

    // A cancel that never restored would bake the abandoned drag.
    expect(restore).toBeGreaterThan(-1);
    expect(clear).toBeGreaterThan(restore);
  });

  it('is the only route the Escape key takes for a transform', () => {
    const escape = source.slice(
      source.indexOf("if (event.key === 'Escape' && (interaction?.type === 'crop'"),
      source.indexOf("if (event.key === 'Enter' && interaction?.type === 'crop')"),
    );

    expect(escape).toContain("if (interaction.type === 'transform') {");
    expect(escape).toContain('cancelActiveTransform(interaction);');
    // Crop and lasso still clear the interaction directly; only transform has a
    // live preview to replay.
    expect(escape).toContain('setInteraction(null);');
    expect(escape).not.toContain('restoreDragStartDocument');
  });

  it('hands both functions to the canvas, which has no other way to reach them', () => {
    const result = source.slice(
      source.indexOf('export interface CanvasInteractionResult {'),
      source.indexOf('type CanvasWandPreviewRequest'),
    );

    expect(result).toContain('readonly commitActiveTransform: (draft: TransformInteraction) => void;');
    expect(result).toContain('readonly cancelActiveTransform: (draft: TransformInteraction) => void;');
  });
});
