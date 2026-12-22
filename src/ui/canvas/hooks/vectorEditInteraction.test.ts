/**
 * IMP33 — source pins for the Direct Selection drag/commit layer.
 *
 * The gesture itself needs pointer capture and a canvas, which do not exist in
 * this node environment (the correctness of each edit op is proven in
 * `src/lib/vector/vectorPathEdit.test.ts`). What CAN rot silently is the wiring, and
 * each pin below guards one of the spec's load-bearing corrections:
 *
 *  - Correction 2/5: `previewContent` must derive from the pristine
 *    `startContent` every frame — deriving from the previous frame's preview
 *    accumulates drift with pointer sample rate, and an accumulated delta is
 *    exactly how one un-invertible quad frame becomes permanent geometry.
 *  - Correction 5: the mapped target is gated by `isReasonablePoint` before it
 *    can reach a preview, because `validateVectorContent` accepts the ±1e9
 *    sentinel as a finite number.
 *  - Single door: commits go through `updateVectorContent` with the History
 *    labels the manual documents (*Move anchor* / *Move handle* / *Nudge
 *    anchor*), and the nudge run carries `coalesceKey` + `undoDocument`.
 *  - Escape abandons a `vectorEdit` interaction with no commit call in reach.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'useCanvasInteraction.ts'),
  'utf8',
);

describe('Direct Selection drag wiring', () => {
  it('derives the drag preview from startContent, never from the previous frame', () => {
    expect(source).toMatch(/moveVectorAnchor\(interaction\.startContent/);
    expect(source).toMatch(/moveVectorHandle\(interaction\.startContent/);
    // The frame-accumulation bug would read the last preview back in.
    expect(source).not.toMatch(/moveVectorAnchor\(interaction\.previewContent/);
    expect(source).not.toMatch(/moveVectorHandle\(interaction\.previewContent/);
  });

  it('guards the mapped drag target with isReasonablePoint before any preview is built', () => {
    const moveBranch = source.slice(source.indexOf("interaction?.type === 'vectorEdit' && interaction.pointerId"));
    const guardIndex = moveBranch.indexOf('isReasonablePoint(target)');
    const previewIndex = moveBranch.indexOf('moveVectorAnchor(interaction.startContent');

    expect(guardIndex).toBeGreaterThan(-1);
    expect(previewIndex).toBeGreaterThan(-1);
    expect(guardIndex).toBeLessThan(previewIndex);
  });

  it('hits projected candidates and treats a null drag projection as a no-preview frame', () => {
    const pointerDown = source.slice(source.indexOf("if (activeTool === 'directSelect')"), source.indexOf("if (activeTool === 'zoom')"));
    const moveBranch = source.slice(source.indexOf("interaction?.type === 'vectorEdit' && interaction.pointerId"));
    const selectionIndex = pointerDown.indexOf('store.setVectorSelection(hit.ref)');
    const pointerSourceIndex = pointerDown.indexOf('const pointerSourcePoint = tryDocumentToSourcePoint(layer, docPoint)');
    const pointerGuardIndex = pointerDown.indexOf('!pointerSourcePoint');
    // The corner grip's own press comes first; an anchor's or a handle's is the last.
    const interactionIndex = pointerDown.lastIndexOf("type: 'vectorEdit'");

    expect(pointerDown).toMatch(/hitTestProjectedVectorAnchors\(/);
    expect(pointerDown).toMatch(/projectVectorAnchors\(/);
    expect(pointerDown).not.toMatch(/docPoint\.x \+ 1/);
    expect(pointerDown).toMatch(/grabbed\.x - pointerSourcePoint\.x/);
    expect(pointerDown).toMatch(/grabbed\.y - pointerSourcePoint\.y/);
    expect(selectionIndex).toBeGreaterThan(-1);
    expect(pointerSourceIndex).toBeGreaterThan(selectionIndex);
    expect(pointerGuardIndex).toBeGreaterThan(pointerSourceIndex);
    expect(interactionIndex).toBeGreaterThan(pointerGuardIndex);
    expect(moveBranch).toMatch(/tryDocumentToSourcePoint\(/);
    expect(moveBranch).toMatch(/if \(!target \|\| !isReasonablePoint\(target\)\)/);
  });

  it('commits through the single door with the documented labels', () => {
    expect(source).toMatch(/store\.updateVectorContent\(\s*interaction\.layerId,\s*interaction\.previewContent,\s*interaction\.kind === 'radius' \? 'Edit corner radius' : interaction\.kind === 'anchor' \? 'Move anchor' : 'Move handle',\s*\)/);
    expect(source).toMatch(/store\.activeTool === 'directSelect'/);
    expect(source).toMatch(/liveLayer\?\.id === interaction\.layerId/);
    expect(source).toMatch(/liveLayer\.vector === interaction\.startContent/);
  });

  it('coalesces the keyboard nudge run with a retained pre-run undo document', () => {
    expect(source).toMatch(/'Nudge anchor', \{\s*coalesceKey: run\.key,\s*undoDocument: run\.undoDocument,\s*\}/);
  });

  it('routes keyboard nudges through the document-space transform helper', () => {
    expect(source).toContain("import { nudgeVectorAnchorInDocument } from '@/lib/vector/vectorAnchorNudge';");
    expect(source).toContain('nudgeVectorAnchorInDocument(layer.vector, layer, ref, { x: dx, y: dy })');
    expect(source).not.toContain('anchor.x + dx');
    expect(source).toContain('layer.locked || !ref');
  });

  it('abandons a vectorEdit drag on Escape', () => {
    expect(source).toMatch(/event\.key === 'Escape' && interaction\?\.type === 'vectorEdit'/);
    expect(source).toMatch(/setInteraction\(null\)/);
  });
});

describe('Pen close target and commit (hx-vectoredit)', () => {
  it('closes on a screen-pixel radius and checks the built path before skipping the stroke', () => {
    const penDown = source.slice(source.indexOf("if (activeTool === 'pen') {"), source.indexOf("if (activeTool === 'directSelect') {"));
    expect(penDown).toMatch(/penDraftCanClose\(existing\.anchors, docPoint, viewport\.zoom\)/);
    expect(source).toMatch(/penPathFillShows\(path\) && style\.fill\.enabled/);
    expect(source).not.toMatch(/session\.closed && style\.fill\.enabled/);
  });
});

describe('Direct Selection Delete key and hover cursor (hx-vectoredit)', () => {
  const deleteBranch = source.slice(
    source.indexOf('// Delete or Backspace removes the selected anchor'),
    source.indexOf("if ((event.key === 'Delete' || event.key === 'Backspace') && !event.repeat && !event.shiftKey && !interaction)"),
  );

  it('deletes the selected anchor as one History step before the pixel-clear branch', () => {
    const pixelIndex = source.indexOf("if ((event.key === 'Delete' || event.key === 'Backspace') && !event.repeat && !event.shiftKey && !interaction)");
    expect(source.indexOf('// Delete or Backspace removes the selected anchor')).toBeGreaterThan(-1);
    expect(source.indexOf('// Delete or Backspace removes the selected anchor')).toBeLessThan(pixelIndex);
    expect(deleteBranch).toMatch(/activeTool === 'directSelect'/);
    expect(deleteBranch).toMatch(/deleteVectorAnchor\(layer\.vector, ref\)/);
    expect(deleteBranch).toMatch(/store\.updateVectorContent\(layer\.id, next, 'Delete anchor'\)/);
    expect(deleteBranch).toMatch(/showToast\(DELETE_VECTOR_ANCHOR_BLOCKED, 'info'\)/);
    // A locked layer refuses before any edit is built.
    expect(deleteBranch.indexOf('layer.locked')).toBeGreaterThan(-1);
    expect(deleteBranch.indexOf('layer.locked')).toBeLessThan(deleteBranch.indexOf('deleteVectorAnchor('));
  });

  it('shows a move cursor over a hittable anchor and grabbing while dragging one', () => {
    expect(source).toMatch(/setVectorEditHover\(/);
    expect(source).toMatch(/interaction\?\.type === 'vectorEdit' \? 'cursor-grabbing'/);
    expect(source).toMatch(/activeTool === 'directSelect' && !interaction && vectorEditHover \? 'cursor-move'/);
  });
});

describe('Space slides a shape or text-box placement drag (hx-vectoredit)', () => {
  it('claims Space for the drag, steps it with the live Space state, and keeps the tool cursor', () => {
    const owns = source.slice(source.indexOf('ownsActiveCanvasDrag: () =>'), source.indexOf('openImage: async'));
    expect(owns).toMatch(/interactionRef\.current\?\.type === 'shape'/);
    expect(owns).toMatch(/interactionRef\.current\?\.type === 'text-placement'/);
    expect(source).toMatch(/stepPlacementDrag\(\{[\s\S]{0,400}spacePressed: spacePressedRef\.current/);
    expect(source).toMatch(/: \(activeTool === 'hand' \|\| spacePanning\) && interaction\?\.type !== 'shape' && interaction\?\.type !== 'text-placement'/);
  });
});
