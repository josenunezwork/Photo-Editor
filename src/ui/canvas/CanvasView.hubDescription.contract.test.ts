import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { CANVAS_GUIDE_INSTRUCTIONS } from '@/lib/shell/guides';

const CANVAS_VIEW = readFileSync(fileURLToPath(new URL('./CanvasView.tsx', import.meta.url)), 'utf8');

describe('canvas workspace boundary on the Project Hub', () => {
  it('makes the whole canvas workspace inert while the Hub is open', () => {
    const workspaceStart = CANVAS_VIEW.indexOf('id="canvas-workspace"');
    const workspaceEnd = CANVAS_VIEW.indexOf('</section>', workspaceStart);
    const workspace = CANVAS_VIEW.slice(workspaceStart, workspaceEnd);

    for (const overlay of ['data-inline-text-editor="true"', 'data-selection-hud=', '<CanvasViewBar ']) {
      expect(workspace).toContain(overlay);
    }
    for (const sibling of ['<ProjectHub', '<CullMode ']) {
      expect(CANVAS_VIEW.indexOf(sibling, workspaceStart), sibling).toBeGreaterThan(workspaceEnd);
    }
    expect(CANVAS_VIEW).toContain('containerRef.current.inert = hubOpen');
  });

  // CanvasView needs a GPU to render, so the wiring is read here; LazySurfaceBoundary.test.tsx throws inside this seat.
  it('keeps a broken Projects page inside its own boundary, not the canvas and its recovery writer', () => {
    const open = CANVAS_VIEW.indexOf('<LazySurfaceBoundary catches="defects" name="Projects" presentation="page"><ProjectHub');
    const close = CANVAS_VIEW.indexOf('</LazySurfaceBoundary>', open);
    expect(open).toBeGreaterThan(CANVAS_VIEW.indexOf('</section>', CANVAS_VIEW.indexOf('id="canvas-workspace"')));
    expect(CANVAS_VIEW.slice(open, close)).toContain('projectsSlot=');
    expect(CANVAS_VIEW.match(/<ProjectHub\b/g)).toHaveLength(1);
  });

  it('retains a text draft if a queued commit arrives after entering the Hub', () => {
    const commitStart = CANVAS_VIEW.indexOf('  const commitInlineTextEdit = useCallback');
    const commitEnd = CANVAS_VIEW.indexOf('  const applyInlineTextMutation', commitStart);
    const commit = CANVAS_VIEW.slice(commitStart, commitEnd);

    expect(commit).toMatch(/if \(useEditorStore.getState\(\).hubOpen\) return \{ kind: 'retained', status: 'hub-open' \};\s*if \(inlineTextComposingRef/);
  });

  it('keeps the guide instructions inside the workspace boundary', () => {
    const start = CANVAS_VIEW.indexOf('<p className="sr-only" id="canvas-guide-instructions">');
    const workspace = CANVAS_VIEW.indexOf('id="canvas-workspace"');
    expect(start).toBeGreaterThan(workspace);
    expect(start).toBeLessThan(CANVAS_VIEW.indexOf('</section>', workspace));
    const paragraph = CANVAS_VIEW.slice(start, CANVAS_VIEW.indexOf('</p>', start));

    expect(paragraph).toContain('{CANVAS_GUIDE_INSTRUCTIONS}');
    // The sentence itself lives in the copy module, never inline in the JSX.
    expect(paragraph).not.toContain('When rulers and guides are visible');
    expect(CANVAS_VIEW).not.toContain(
      'When rulers and guides are visible, drag from the top ruler for a horizontal guide',
    );
  });

  it('keeps the described element and its IDREF mounted unconditionally', () => {
    expect(CANVAS_VIEW).toContain('aria-describedby="canvas-guide-instructions"');
    // The editor's description remains attached across Hub visits.
    const start = CANVAS_VIEW.indexOf('<p className="sr-only" id="canvas-guide-instructions">');
    const preceding = CANVAS_VIEW.slice(start - 400, start);
    expect(preceding).not.toContain('hubOpen ?');
    expect(preceding).not.toContain('document ?');
  });

  it('imports the sentence from the guides copy module', () => {
    expect(CANVAS_VIEW).toContain('CANVAS_GUIDE_INSTRUCTIONS,');
    expect(CANVAS_GUIDE_INSTRUCTIONS.startsWith('When rulers and guides are visible')).toBe(true);
    expect(CANVAS_GUIDE_INSTRUCTIONS.endsWith('Hold Alt while moving a layer or a guide to turn off snapping.')).toBe(true);
  });
});
