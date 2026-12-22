import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

// The four before/after split handles draw one focus ring on their knob: 2px, 1px offset, offset colour --bg-app. The
// hue is --ask-hover on Ask's surfaces and --accent-hover on the editor canvas. Classes are read from source because the
// knobs sit in large components that need a document, a canvas and a drag to mount.
const read = (path: string) => readFileSync(resolve(import.meta.dirname, '../../..', path), 'utf8');

const ASK_KNOBS = ['src/ui/canvas/overlay/ResultSplitCompare.tsx', 'src/ui/automation/agentRun/generalImage/GeneralImageCompareView.tsx'];

describe('split handle knobs share one focus ring', () => {
  it.each(ASK_KNOBS)('%s: 2px --ask-hover ring, offset 1 in --bg-app', (file) => {
    const source = read(file);
    expect(source).toContain('group-focus-visible:ring-2 group-focus-visible:ring-[var(--ask-hover)] group-focus-visible:ring-offset-1 group-focus-visible:ring-offset-app');
  });

  it('the shared grip takes --ask-hover or --accent-hover, never its own tone, with the same offset', () => {
    const source = read('src/ui/primitives/compareSplitControls.tsx');
    expect(source).toContain('group-focus-visible:ring-[var(--ask-hover)]');
    expect(source).toContain('group-focus-visible:ring-[var(--accent-hover)]');
    expect(source).not.toContain('ring-[var(--grip-tone)]');
    expect(source).toContain('group-focus-visible:ring-offset-1 group-focus-visible:ring-offset-app');
  });

  it('the editor canvas knob is --accent-hover at offset 1 in --bg-app, with no border recolour', () => {
    const source = read('src/ui/canvas/CanvasView.tsx');
    expect(source).toContain('group-focus-visible:ring-2 group-focus-visible:ring-accent-hover group-focus-visible:ring-offset-1 group-focus-visible:ring-offset-app');
    expect(source).not.toContain('group-focus-visible:border-accent-hover');
  });

  it('the engine result box lets .focus-ring draw its ring alone, with no ring-2 on top', () => {
    const source = read('src/ui/automation/agentRun/generalImage/GeneralImageCanvasResult.tsx');
    expect(source).toContain('hover:border-[var(--ask-action)]"');
    expect(source).not.toMatch(/hover:border-\S+ focus-visible:ring-2/);
  });
});
