import { describe, expect, it } from 'vitest';

import type { DocumentGeometryOperation } from '@/lib/document/documentGeometry';

import {
  geometryEditDocumentChangedMessage,
  geometryEditNotReadyMessage,
  geometryEditResourceLimitMessage,
  geometryEditUnrepresentableMessage,
} from './geometryEditCopy';
import {
  geometryEditRendererUnavailableMessage,
  geometryEditBusyMessage,
  geometryEditFailedMessage,
  geometryEditRecoveryRequiredMessage,
  geometryEditSuccessMessage,
  geometryEditHistoryLabel,
} from './geometryEditResultCopy';

const CROP: DocumentGeometryOperation = { kind: 'crop', x: 0, y: 0, width: 2, height: 2 };
const SCALE: DocumentGeometryOperation = { kind: 'scale-image', width: 2, height: 2 };
const RESIZE: DocumentGeometryOperation = { kind: 'resize-canvas', width: 2, height: 2, anchor: 'center' };

const OPERATIONS: readonly DocumentGeometryOperation[] = [
  CROP,
  SCALE,
  RESIZE,
  { kind: 'flip-horizontal' },
  { kind: 'flip-vertical' },
  { kind: 'rotate-90-cw' },
  { kind: 'rotate-90-ccw' },
];

describe('geometry edit copy', () => {
  it('names the operation the user asked for in every outcome sentence', () => {
    expect(geometryEditSuccessMessage(SCALE)).toBe('Scale image applied.');
    expect(geometryEditFailedMessage({ kind: 'flip-vertical' })).toBe('Flip vertical could not be applied.');
    expect(geometryEditRecoveryRequiredMessage(SCALE)).toBe(
      'Scale image could not be undone safely. Editing is blocked until you reload.',
    );
  });

  it('says nothing after an edit the canvas already shows, such as a crop', () => {
    for (const operation of OPERATIONS.filter(({ kind }) => kind !== 'scale-image')) expect(geometryEditSuccessMessage(operation)).toBeNull();
  });

  it('derives every outcome sentence from the History label so the toast and the row cannot drift', () => {
    for (const operation of OPERATIONS) {
      const label = geometryEditHistoryLabel(operation);
      expect(geometryEditFailedMessage(operation)).toBe(`${label} could not be applied.`);
      expect(geometryEditRecoveryRequiredMessage(operation)).toBe(
        `${label} could not be undone safely. Editing is blocked until you reload.`,
      );
    }
  });

  it('never reports a geometry edit under the generic name round 4 shipped', () => {
    for (const operation of OPERATIONS) {
      expect(geometryEditSuccessMessage(operation)).not.toBe('Geometry change applied.');
      expect(geometryEditFailedMessage(operation)).not.toBe('The geometry change could not be applied.');
      expect(geometryEditRecoveryRequiredMessage(operation)).not.toBe('Geometry recovery is required.');
    }
  });

  it('agrees with the blocking recovery dialog instead of inventing a second instruction', () => {
    // AppShell's AutomationRecoveryGuard is already on screen with its Reload
    // control when this toast fires; the toast must not name a different remedy.
    expect(geometryEditRecoveryRequiredMessage(CROP)).toContain('Editing is blocked until you reload.');
  });

  it('uses plain words instead of engineering jargon in every refusal toast', () => {
    const messages = [
      geometryEditNotReadyMessage,
      geometryEditUnrepresentableMessage,
      geometryEditResourceLimitMessage,
      geometryEditRendererUnavailableMessage,
      geometryEditDocumentChangedMessage,
      geometryEditBusyMessage,
    ];
    expect(messages).toHaveLength(6);
    for (const message of messages) {
      expect(message, message).not.toMatch(/geometry change|geometry|raster|renderer|represented|resource limit|document/iu);
    }
  });

  it('reassures the person that the refused change did not alter their photo', () => {
    for (const message of [
      geometryEditNotReadyMessage,
      geometryEditUnrepresentableMessage,
      geometryEditResourceLimitMessage,
      geometryEditRendererUnavailableMessage,
      geometryEditBusyMessage,
    ]) {
      expect(message, message).toContain('Your photo is unchanged.');
    }
    expect(geometryEditDocumentChangedMessage).toContain('not applied');
  });
});
