import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * Byte admission is only honest if it runs before the first allocation
 * (IMP19 lane C, constraint 3): a guard that fires after a texture, backup
 * copy, or upload exists is admission theater. Runtime tests cannot see that
 * ordering — the refused path performs no observable work either way — so this
 * suite pins it at the source level for every UI-shaped guarded callback,
 * following the source-scanning precedent of `MenuBar.memoDeps.test.ts` and
 * the agent-run rollback isolation suite. (That suite's own reference scan
 * matches file paths in raw text, so it is deliberately not named here.)
 */

const CANVAS_VIEW = readFileSync(fileURLToPath(new URL('./CanvasView.tsx', import.meta.url)), 'utf8');
const DOCUMENT_IO = readFileSync(fileURLToPath(new URL('./hooks/useDocumentIO.ts', import.meta.url)), 'utf8');

function callbackSlice(source: string, sourceLabel: string, startAnchor: string, endAnchor: string): string {
  const start = source.indexOf(startAnchor);
  expect(start, `${sourceLabel} declares ${startAnchor}`).toBeGreaterThanOrEqual(0);
  const end = source.indexOf(endAnchor, start + startAnchor.length);
  expect(end, `${sourceLabel} bounds ${startAnchor} with ${endAnchor}`).toBeGreaterThan(start);

  return source.slice(start, end);
}

function expectAdmissionPrecedes(slice: string, label: string, firstEffects: readonly string[]): void {
  const admissionIndex = slice.indexOf('admitDocumentByteGrowth(');
  expect(admissionIndex, `${label} asks admitDocumentByteGrowth`).toBeGreaterThanOrEqual(0);
  expect(slice.indexOf('admitDocumentByteGrowth(', admissionIndex + 1), `${label} asks exactly once`).toBe(-1);

  for (const effect of firstEffects) {
    const effectIndex = slice.indexOf(effect);
    expect(effectIndex, `${label} still performs ${effect}`).toBeGreaterThanOrEqual(0);
    expect(admissionIndex, `${label}: admission must precede ${effect}`).toBeLessThan(effectIndex);
  }
}

function expectPredictedAdmissionsPrecede(slice: string, label: string, firstEffects: readonly string[]): void {
  const firstAdmission = slice.indexOf('admitPredictedDocumentByteGrowth(');
  expect(firstAdmission, `${label} asks durable predicted admission`).toBeGreaterThanOrEqual(0);
  const secondAdmission = slice.indexOf('admitPredictedDocumentByteGrowth(', firstAdmission + 1);
  expect(secondAdmission, `${label} asks transient predicted admission`).toBeGreaterThan(firstAdmission);
  expect(slice.indexOf('admitPredictedDocumentByteGrowth(', secondAdmission + 1), `${label} asks exactly twice`).toBe(-1);

  for (const effect of firstEffects) {
    const effectIndex = slice.indexOf(effect);
    expect(effectIndex, `${label} performs ${effect}`).toBeGreaterThanOrEqual(0);
    expect(secondAdmission, `${label}: both admissions must precede ${effect}`).toBeLessThan(effectIndex);
  }
}

describe('byte admission precedes the first allocation in every UI-shaped guarded callback', () => {
  it('surfaces store-shaped admission refusals as one existing error toast', () => {
    const warningEffect = callbackSlice(
      CANVAS_VIEW,
      'CanvasView',
      '// Sibling channel for the byte-admission seam:',
      'const clearNotificationHistory = useCallback',
    );

    expect(warningEffect).toContain('documentByteAdmissionWarning');
    expect(warningEffect).toContain("showToast(documentByteAdmissionWarning.message, 'error')");
    expect(warningEffect).toContain('dismissDocumentByteAdmissionWarning()');
  });

  it('routes scaleImage to the shared checked geometry executor', () => {
    const slice = callbackSlice(CANVAS_VIEW, 'CanvasView', 'const scaleImage = useCallback', 'const contentAwareScale = useCallback');

    expect(slice).toContain("executeManualDocumentGeometry({ kind: 'scale-image', width: safeWidth, height: safeHeight })");
  });

  it('makes durable and transient geometry admissions before codec preparation and resource work', () => {
    const transaction = callbackSlice(
      CANVAS_VIEW,
      'CanvasView',
      'const plannedSelectionBytes = planned.selectionPlan?.outputBytes',
      'const witness = prepared.commitCompletedDocumentResourceCommand(',
    );

    expectPredictedAdmissionsPrecede(transaction, 'manual document geometry', [
      'prepareAgentDocumentGeometryResources()',
      'materializeDocumentGeometryPlan(',
      'captureAgentDocumentGeometryResources(',
      'transformDocumentGeometryResourceBundle(',
      'restoreAgentDocumentGeometryResourcesChecked(',
    ]);
  });

  it('contentAwareScale admits before the deferred readback/carve/upload work', () => {
    const slice = callbackSlice(CANVAS_VIEW, 'CanvasView', 'const contentAwareScale = useCallback', 'const extractImagePalette = useCallback');

    expectAdmissionPrecedes(slice, 'contentAwareScale', [
      'deferHeavyWork(',
      'readCompositePixelsSrgb(',
      'uploadPixelsToLayer(',
      'commitCompletedDocumentResourceCommand(',
    ]);
  });

  it('createNewDocument admits before the background layer texture exists', () => {
    const slice = callbackSlice(DOCUMENT_IO, 'useDocumentIO', 'const createNewDocument = useCallback', 'const createSample = useCallback');

    expectAdmissionPrecedes(slice, 'createNewDocument', [
      'disposeAll()',
      'createLayerTexture(',
      'setLoadedDocument(',
    ]);
  });

  it('the place path admits before decodeToLayer creates the placed texture', () => {
    const slice = callbackSlice(DOCUMENT_IO, 'useDocumentIO', 'const currentDocument = useEditorStore.getState().document;', 'const openProject = useCallback');

    expectAdmissionPrecedes(slice, 'openImage place branch', [
      'decodeToLayer(',
      'commitDocumentChange(',
    ]);
  });

  it('keeps the open-existing-content path unguarded by design (owner call C-2)', () => {
    const openBranch = callbackSlice(DOCUMENT_IO, 'useDocumentIO', 'const openImage = useCallback', 'const currentDocument = useEditorStore.getState().document;');

    // The `'open'` branch replaces the session with the user's own existing
    // file; refusing it is an owner decision this round does not take.
    expect(openBranch).toContain('decodeToDocument(');
    expect(openBranch).not.toContain('admitDocumentByteGrowth(');
  });
});
