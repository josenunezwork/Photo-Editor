import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';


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
});
