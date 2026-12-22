import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const CANVAS_VIEW = readFileSync(fileURLToPath(new URL('../CanvasView.tsx', import.meta.url)), 'utf8');
const INLINE_TEXT_PLANE = readFileSync(fileURLToPath(new URL('./InlineTextEditorPlane.tsx', import.meta.url)), 'utf8');

function sourceRegion(start: string, end: string): string {
  const startIndex = CANVAS_VIEW.indexOf(start);
  const endIndex = CANVAS_VIEW.indexOf(end, startIndex + start.length);
  expect(startIndex, 'start marker ' + start).toBeGreaterThanOrEqual(0);
  expect(endIndex, 'end marker ' + end).toBeGreaterThan(startIndex);
  return CANVAS_VIEW.slice(startIndex, endIndex);
}

describe('InlineTextEditor bundle boundary', () => {
  it('loads the React editing surface only when a text edit begins', () => {
    expect(CANVAS_VIEW).not.toContain("import { InlineTextEditor } from './overlay/InlineTextEditor';");
    expect(CANVAS_VIEW).not.toContain('@/lib/text/textGeometry');
    expect(CANVAS_VIEW).toContain("retryableSurface(async () => ({ default: (await import('./overlay/InlineTextEditorPlane'))");
    expect(CANVAS_VIEW).toMatch(/<Suspense fallback=\{null\}>\s*<InlineTextEditorPlaneLazy/);
    expect(INLINE_TEXT_PLANE).toContain("import { InlineTextEditor } from './InlineTextEditor';");
    expect(INLINE_TEXT_PLANE).toContain('@/lib/text/textGeometry');
    expect(INLINE_TEXT_PLANE).toContain('textSourceViewportProjection(layer, viewport)');
    expect(INLINE_TEXT_PLANE).toContain('tryTextViewportToSourcePoint(layer, viewport');
    // Browser/E2E selectors identify the stable CanvasView shell, while the
    // imported plane may suspend during its first offline use.
    expect(CANVAS_VIEW).toContain('data-inline-text-editor="true"');
    expect(INLINE_TEXT_PLANE).not.toContain('data-inline-text-editor="true"');
  });

  it('does not classify the offline-capable text editor as on-demand', () => {
    expect(CANVAS_VIEW).not.toContain('agent-lazy/InlineTextEditor');
  });

  it('mounts the native draft input outside the suspended presentation', () => {
    const overlay = sourceRegion('data-inline-text-editor="true"', 'ref={inlineTextActionsRef}');

    expect(overlay).toMatch(/<InlineTextInput\b[\s\S]*?<Suspense fallback=\{null\}>\s*<InlineTextEditorPlaneLazy\b/);
  });

  it('hides the committed layer only in the compositor and restores it on every editor exit', () => {
    const renderLoop = sourceRegion(
      // Delimiter only: the frame body's signature is not what this test pins,
      // so match the declaration without its parameter list. The frame body
      // is `renderFrame`; `render` is only the loop that reschedules it.
      '    const renderFrame = (',
      '    renderNowRef.current = renderFrame;',
    );
    const setter = sourceRegion(
      '  const setInlineTextEdit = useCallback((next: SetStateAction<InlineTextEditState | null>) => {',
      '  const sourceDocumentDraftIsActive = useCallback',
    );
    const invalidation = sourceRegion(
      '  useEffect(() => {\n    if (!inlineTextEdit) {',
      '  useEffect(() => {\n    if (compareEffectsPeek) {',
    );
    const begin = sourceRegion(
      '  const beginInlineTextEdit = useCallback((layer: Layer, creationCommand?: Command, press?: InlineTextPress) => {',
      '  const cancelInlineTextEdit = useCallback',
    );
    const cancel = sourceRegion(
      '  const cancelInlineTextEdit = useCallback(() => {',
      '  const commitInlineTextEdit = useCallback',
    );
    const commit = sourceRegion(
      '  const commitInlineTextEdit = useCallback',
      '  const confirmDiscardIfNeeded = useCallback',
    );

    // The projection wraps whichever document the frame draws: the previewed
    // document, or its crop-rotated form while a crop is live. Either way the
    // hide happens on the render-only copy and takes the visibility target.
    expect(renderLoop).toMatch(
      /documentForInlineTextEdit\(\s*(?:[^;]*?:\s*)?renderDocumentWithPreviews,\s*inlineTextVisibilityTargetRef\.current,?\s*\)/,
    );
    expect(renderLoop.match(/documentForInlineTextEdit\(/g) ?? []).toHaveLength(1);
    expect(setter).toContain('if (resolved === null) {');
    expect(setter).toContain('inlineTextVisibilityTargetRef.current = null;');
    expect(setter).toContain('dirtyRef.current = true;');
    expect(invalidation).toContain('inlineTextEdit.newLayer ? inlineTextEdit.documentId : inlineTextVisibilityTargetRef.current?.documentId');
    // A lock on any parent group holds the draft exactly as the layer's own lock does.
    expect(invalidation).toContain('layerHasLockedAncestry(document, layer)');
    expect(invalidation).toContain('lockedTextDraftRetainedMessage(layer.name, !layer.locked)');
    expect(begin).toContain('layerHasLockedAncestry(currentDocument, layer)');
    expect(begin).toContain('layerHasLockedAncestry(editDocument, editLayer)');
    expect(commit).toContain('layerHasLockedAncestry(beforeEdit.document, layer)');
    expect(invalidation).toContain('setInlineTextEdit(null);');
    expect(begin).toContain('inlineTextVisibilityTargetRef.current = {');
    expect(begin).toContain('documentId: editDocument.id');
    expect(begin).toContain('dirtyRef.current = true;');
    expect(cancel).toContain('setInlineTextEdit(null);');
    expect(commit).toContain('setInlineTextEdit(null);');
    expect(CANVAS_VIEW).not.toContain('setLayerVisibility(layer.id, false');
  });
});
