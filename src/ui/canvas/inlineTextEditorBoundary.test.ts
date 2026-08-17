import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const CANVAS_VIEW = readFileSync(fileURLToPath(new URL('./CanvasView.tsx', import.meta.url)), 'utf8');

describe('InlineTextEditor bundle boundary', () => {
  it('loads the React editing surface only when a text edit begins', () => {
    expect(CANVAS_VIEW).not.toContain("import { InlineTextEditor } from './InlineTextEditor';");
    expect(CANVAS_VIEW).toContain("lazy(() => import('./InlineTextEditor')");
    expect(CANVAS_VIEW).toContain('<Suspense fallback={null}>\n            <InlineTextEditorLazy');
  });

  it('does not classify the offline-capable text editor as on-demand', () => {
    expect(CANVAS_VIEW).not.toContain("agent-lazy/InlineTextEditor");
  });

});
