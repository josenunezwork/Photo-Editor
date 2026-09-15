import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/*
 * CR7 Cut 2 — the ring assist's structural contract.
 *
 * `useCanvasInteraction.ts` is 5.6k lines of store-bound gesture code with no
 * rendered-hook harness in the repository; the file's two existing test
 * neighbours (`protectedLayerGesture.test.ts`, `useCanvasInteraction.pressure.test.ts`)
 * both read it as TEXT for exactly that reason. This file follows them, and
 * pins the one fact the whole cut rests on: the ring branch reaches NO mutation.
 * Behaviour in a real browser is proven by
 * `tests/e2e/circle-it.agent-run.browser.spec.ts`.
 */

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'useCanvasInteraction.ts'),
  'utf8',
);
const types = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'interactionTypes.ts'),
  'utf8',
);

function sliceRequired(haystack: string, start: string, end: string): string {
  const startIndex = haystack.indexOf(start);
  expect(startIndex, `missing start anchor: ${start}`).toBeGreaterThanOrEqual(0);
  const endIndex = haystack.indexOf(end, startIndex + start.length);
  expect(endIndex, `missing end anchor after ${start}`).toBeGreaterThan(startIndex);
  return haystack.slice(startIndex, endIndex);
}

/** Everything the pointer-up handler does for a staged ring, and nothing else. */
function ringPointerUpBranch(): string {
  return sliceRequired(
    source,
    '} else if (circleItRingGestureFinishedV1(document, interaction)) {',
    "} else if (document && interaction?.type === 'lasso' && interaction.mode === 'freehand') {",
  );
}

/** Everything the pointer-down handler does when the ring is armed. */
function ringPointerDownBranch(): string {
  return sliceRequired(
    source,
    '} else if (circleItRingRef.current?.armed) {',
    "        setInteraction({ type: 'lasso', mode: 'freehand', points: [docPoint] });",
  );
}

describe('Circle It ring assist — the mode', () => {
  it('is a Lasso interaction mode, not a new interaction type', () => {
    expect(types).toContain("mode: 'freehand' | 'polygon' | 'ring-assist';");
    expect(source).not.toContain("type: 'ringAssist'");
    expect(source).not.toContain("type: 'circleIt'");
  });

  it('arms only through the explicit port, never a modifier chord', () => {
    const down = ringPointerDownBranch();
    expect(down).toContain("setInteraction({ type: 'lasso', mode: 'ring-assist', points: [docPoint] });");
    // cr7 § 3.4: "it does not reserve global Alt/Option-drag".
    expect(down).not.toContain('altKey');
    expect(down).not.toContain('metaKey');
    expect(down).not.toContain('ctrlKey');
  });

  it('abandons a previously staged ring when a new press starts', () => {
    expect(ringPointerDownBranch()).toContain('circleItRingRef.current.onRingCleared();');
  });
});

describe('Circle It ring assist — pointer-up only stages', () => {
  it('hands the path to the review surface', () => {
    expect(ringPointerUpBranch()).toContain('circleItRingRef.current?.onRingStaged(');
  });

  it('touches nothing that could mutate a selection, a document, or History', () => {
    const branch = ringPointerUpBranch();
    for (const forbidden of [
      'applySelection',
      'commitDocumentChange',
      'commitCompletedResourceCommand',
      'previewDocument',
      'rasterizePolygon',
      'applyFeatherRadius',
      'useEditorStore',
    ]) {
      expect(branch, `the ring branch must not reach ${forbidden}`).not.toContain(forbidden);
    }
  });

  it('refuses a path too short to enclose an area', () => {
    expect(ringPointerUpBranch()).toContain('staged.length >= 3');
  });

  it('leaves the freehand branch the only Lasso path that applies a selection', () => {
    const freehand = sliceRequired(
      source,
      "} else if (document && interaction?.type === 'lasso' && interaction.mode === 'freehand') {",
      "} else if (interaction?.type === 'shape') {",
    );
    expect(freehand).toContain("'Lasso select'");
    expect(freehand).toContain('applySelection(');
  });
});

describe('Circle It ring assist — every abandonment clears', () => {
  it('clears on a cancelled pointer', () => {
    const cancelBranch = sliceRequired(
      source,
      'if (cancelled && interaction) {',
      '      setInteraction(null);\n    } else if',
    );
    expect(cancelBranch).toContain("interaction.mode === 'ring-assist'");
    expect(cancelBranch).toContain('onRingCleared();');
  });

  it('clears on Escape, through the Lasso branch that already existed', () => {
    const escape = sliceRequired(
      source,
      "if (event.key === 'Escape' && (interaction?.type === 'crop' || interaction?.type === 'transform' || interaction?.type === 'lasso')) {",
      'setInteraction(null);',
    );
    expect(escape).toContain("interaction.mode === 'ring-assist'");
    expect(escape).toContain('onRingCleared();');
  });

  it('does not let Enter commit a ring the way it commits a polygon', () => {
    const enter = sliceRequired(
      source,
      "if (event.key === 'Enter' && interaction?.type === 'lasso' && interaction.mode === 'polygon') {",
      'setInteraction(null);',
    );
    expect(enter).not.toContain('ring-assist');
  });
});

describe('Circle It ring assist — the port', () => {
  it('is optional, so an un-armed Lasso is byte-identical to the shipped one', () => {
    expect(source).toContain('readonly circleItRing?: CircleItRingPortV1;');
  });

  it('is read through a ref so a rebuilt port cannot restart a gesture', () => {
    expect(source).toContain('const circleItRingRef = useRef<CircleItRingPortV1 | undefined>(circleItRing);');
  });

  it('exposes no way to publish a selection', () => {
    const port = sliceRequired(source, 'export interface CircleItRingPortV1 {', '}');
    expect(port).toContain('readonly armed: boolean;');
    expect(port).toContain('onRingStaged');
    expect(port).toContain('onRingCleared');
    expect(port).not.toContain('Selection');
    expect(port).not.toContain('accept');
  });
});


describe('Creative Session detached ring cancellation', () => {
  it('distinguishes starting a ring from abandoning it without adding a publish path', () => {
    expect(ringPointerDownBranch()).not.toContain('onRingCancelled');
    const cancelled = sliceRequired(source, 'if (cancelled && interaction)', '} else if (interaction?.type');
    expect(cancelled).toContain('onRingCancelled?.()');
    expect(ringPointerUpBranch()).toContain('onRingCancelled?.()');
    // The transform arm now delegates to `cancelActiveTransform`, which owns the
    // `mode !== 'scale'` restore; the anchor is the arm itself, not its body.
    const escape = sliceRequired(source, "if (event.key === 'Escape' && (interaction?.type === 'crop'", "if (interaction.type === 'transform')");
    expect(escape).toContain('onRingCancelled?.()');
    const staged = sliceRequired(ringPointerUpBranch(), 'if (staged.length >= 3)', '} else {');
    expect(staged).not.toContain('onRingCancelled');
    expect(staged).not.toMatch(/setSelection|applySelection|pushHistory|commitDocument/);
  });
});
