import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { CANVAS_GUIDE_INSTRUCTIONS } from '@/lib/shell/guides';

/**
 * `<section aria-label="Canvas workspace">` is described by
 * `#canvas-guide-instructions`, and the Project Hub renders inside that same
 * section. So on the Hub — where there is no ruler, no guide and no Move tool —
 * a screen reader heard the editor's four-sentence guide narration before any
 * of the product's own content.
 *
 * The fix is the text, never the element: the `<p>` and its id stay mounted so
 * the IDREF cannot dangle and the five always-mounted announcement channels
 * that follow keep their shape (see
 * `transientDocumentPreviewWiring.contract.test.ts`, which slices this literal
 * to the next `<canvas`).
 */
const CANVAS_VIEW = readFileSync(fileURLToPath(new URL('./CanvasView.tsx', import.meta.url)), 'utf8');

describe('canvas workspace description on the Project Hub', () => {
  it('renders the guide instructions only while the Hub is closed', () => {
    const start = CANVAS_VIEW.indexOf('<p className="sr-only" id="canvas-guide-instructions">');
    expect(start).toBeGreaterThan(-1);
    const paragraph = CANVAS_VIEW.slice(start, CANVAS_VIEW.indexOf('</p>', start));

    expect(paragraph).toContain("{hubOpen ? '' : CANVAS_GUIDE_INSTRUCTIONS}");
    // The sentence itself lives in the copy module, never inline in the JSX.
    expect(paragraph).not.toContain('When rulers and guides are visible');
    expect(CANVAS_VIEW).not.toContain(
      'When rulers and guides are visible, drag from the top ruler for a horizontal guide',
    );
  });

  it('keeps the described element and its IDREF mounted unconditionally', () => {
    expect(CANVAS_VIEW).toContain('aria-describedby="canvas-guide-instructions"');
    // No conditional wraps the paragraph itself — only its text is conditional.
    const start = CANVAS_VIEW.indexOf('<p className="sr-only" id="canvas-guide-instructions">');
    const preceding = CANVAS_VIEW.slice(start - 400, start);
    expect(preceding).not.toContain('hubOpen ?');
    expect(preceding).not.toContain('document ?');
  });

  it('imports the sentence from the guides copy module', () => {
    expect(CANVAS_VIEW).toContain('CANVAS_GUIDE_INSTRUCTIONS,');
    expect(CANVAS_GUIDE_INSTRUCTIONS.startsWith('When rulers and guides are visible')).toBe(true);
    expect(CANVAS_GUIDE_INSTRUCTIONS.endsWith('Hold Alt while moving a layer to bypass guide snapping.')).toBe(true);
  });
});
