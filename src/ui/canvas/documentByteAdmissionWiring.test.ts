import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * Byte admission is only honest if it runs before the first allocation
 * (IMP19 lane C, constraint 3): a guard that fires after a texture, backup
 * copy, or upload exists is admission theater. Runtime tests cannot see that
 * ordering — the refused path performs no observable work either way — so this
 * suite pins it at the source level for every UI-shaped guarded callback,
 * following the source-scanning precedent of the agent-run rollback isolation suite. (That suite's own reference scan
 * matches file paths in raw text, so it is deliberately not named here.)
 */

const CANVAS_VIEW = readFileSync(fileURLToPath(new URL('./CanvasView.tsx', import.meta.url)), 'utf8');
const CONTENT_AWARE_SCALE = readFileSync(fileURLToPath(new URL('./hooks/useContentAwareScale.ts', import.meta.url)), 'utf8');
const GEOMETRY_TRANSACTION = readFileSync(fileURLToPath(new URL('./manualGeometryTransaction.ts', import.meta.url)), 'utf8');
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

function expectContentAwareScaleAdmissionPrecedes(slice: string): void {
  const admissionIndex = slice.indexOf('admitPredictedDocumentByteGrowth(');
  expect(admissionIndex, 'contentAwareScale asks predicted byte admission').toBeGreaterThanOrEqual(0);
  expect(
    slice.indexOf('admitPredictedDocumentByteGrowth(', admissionIndex + 1),
    'contentAwareScale asks exactly one predicted byte admission',
  ).toBe(-1);

  const finalOutputBytes = 'const finalOutputBytes = safeWidth * safeHeight * 4;';
  const finalOutputBytesIndex = slice.indexOf(finalOutputBytes);
  expect(finalOutputBytesIndex, `contentAwareScale includes ${finalOutputBytes}`).toBeGreaterThanOrEqual(0);
  expect(finalOutputBytesIndex, 'contentAwareScale calculates the final redo charge before admitting it').toBeLessThan(admissionIndex);
  const admissionArgs = [
    'beforeDocument: currentDocument',
    'predictedAfterRetainedBytes: estimateDocumentRetainedBytes(after)',
    'historyBytes: initial.history.estimatedMemoryBytes',
    'additionalCommandHistoryBytes: finalOutputBytes',
  ];
  const refusal = 'if (!admission.admitted) {';
  const refusalIndex = slice.indexOf(refusal);
  const refusalEnd = slice.indexOf('\n      }\n\n      if (contentAwareScaleOperationRef.current', refusalIndex);
  expect(refusalIndex, `contentAwareScale includes ${refusal}`).toBeGreaterThanOrEqual(0);
  expect(refusalEnd, 'contentAwareScale bounds the admission refusal before it reserves busy work').toBeGreaterThan(refusalIndex);
  const refusalBlock = slice.slice(refusalIndex, refusalEnd);
  expect(refusalBlock, 'contentAwareScale surfaces an admission refusal').toContain("showToast(admission.refusal.message, 'error')");
  expect(refusalBlock, 'contentAwareScale returns after an admission refusal').toContain('return;');
  for (const requirement of [...admissionArgs, refusal]) {
    const requirementIndex = slice.indexOf(requirement);
    expect(requirementIndex, `contentAwareScale includes ${requirement}`).toBeGreaterThanOrEqual(0);
    expect(admissionIndex, `contentAwareScale admits before ${requirement}`).toBeLessThan(requirementIndex);
  }

  for (const effect of [
    'deferHeavyWork(',
    'readCompositePixelsSrgb(',
    'contentAwareScaleWorkSteps(',
    'uploadPixelsToLayer(',
    'commitCompletedDocumentResourceCommand(',
  ]) {
    const effectIndex = slice.indexOf(effect);
    expect(effectIndex, `contentAwareScale still performs ${effect}`).toBeGreaterThanOrEqual(0);
    expect(admissionIndex, `contentAwareScale: admission must precede ${effect}`).toBeLessThan(effectIndex);
    expect(refusalEnd, `contentAwareScale: completed admission refusal must precede ${effect}`).toBeLessThan(effectIndex);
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
    const slice = callbackSlice(CANVAS_VIEW, 'CanvasView', 'const scaleImage = useCallback', 'const contentAwareScale = useContentAwareScale(');

    expect(slice).toContain("executeManualDocumentGeometry({ kind: 'scale-image', width: safeWidth, height: safeHeight, ...(sampling ? { sampling } : {}) }");
  });

  it('makes durable and transient geometry admissions before codec preparation and resource work', () => {
    const transaction = callbackSlice(
      GEOMETRY_TRANSACTION,
      'manualGeometryTransaction',
      'const plannedSelectionBytes = planned.selectionPlan?.outputBytes',
      'const retainedBefore = beforeBundle',
    );

    expectPredictedAdmissionsPrecede(transaction, 'manual document geometry', [
      'prepareAgentDocumentGeometryResources()',
      'materializeDocumentGeometryPlan(',
      'captureAgentDocumentGeometryResources(',
      'transformDocumentGeometryResourceBundle(',
      'restoreAgentDocumentGeometryResourcesChecked(',
    ]);
  });

  it('contentAwareScale reserves its final redo buffer before deferred readback, cooperative carve, upload, and History publication', () => {
    const slice = callbackSlice(CONTENT_AWARE_SCALE, 'useContentAwareScale', 'const contentAwareScale = useCallback', 'return contentAwareScale;');

    expectContentAwareScaleAdmissionPrecedes(slice);
  });

  it('createNewDocument refuses on the hardware texture size and on the real allocation before it publishes', () => {
    const slice = callbackSlice(DOCUMENT_IO, 'useDocumentIO', 'const createNewDocument = useCallback', 'const createSample = useCallback');

    // A New Canvas is no longer refused at a fixed byte estimate (local
    // paging bounds residency). What must still hold is the order: the
    // hardware-dimension refusal comes before any resource work, and the
    // texture is allocated and filled inside the guarded block that disposes
    // it and throws, all before the editor is handed the document.
    expect(slice).not.toContain('admitDocumentByteGrowth(');
    const order = [
      'safeWidth > compositor.caps.maxTextureSize',
      'throw new FileOpenRefusal(IO_COPY.canvasTooLarge(',
      'disposeAll()',
      'try {\n',
      'createLayerTexture(',
      'clearLayer(',
      '} catch {\n',
      'compositor.resources.dispose(layer.id)',
      'throw new FileOpenRefusal(`This device could not make',
      'setLoadedDocument(',
    ].map((effect) => {
      const index = slice.indexOf(effect);
      expect(index, `createNewDocument still performs ${effect}`).toBeGreaterThanOrEqual(0);
      expect(slice.indexOf(effect, index + 1), `createNewDocument performs ${effect} exactly once`).toBe(-1);
      return index;
    });
    expect(order).toEqual([...order].sort((left, right) => left - right));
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
