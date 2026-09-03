import { createBlankDocument, bumpRevision } from '@/model/Document';
import { describe, expect, it } from 'vitest';

import {
  centaurDocumentChangeVerdictV1,
  centaurTurnEligibleV1,
  openCentaurEditWindowV1,
  reanchorCentaurEditWindowV1,
  type CentaurEditWindowContextV1,
} from './centaurEditWindow';

const openedDocument = createBlankDocument(16, 16, 'Centaur substrate');
const context: CentaurEditWindowContextV1 = Object.freeze({
  stage: 'paused',
  runId: 'run-1',
  checkpointEpoch: 7,
});
const window = openCentaurEditWindowV1({
  runId: 'run-1',
  checkpointEpoch: 7,
  document: openedDocument,
});

describe('centaur turn eligibility', () => {
  it('offers only an unsupported-command gap', () => {
    expect(centaurTurnEligibleV1('unsupported-command')).toBe(true);
    expect(centaurTurnEligibleV1('missing-observation')).toBe(false);
    expect(centaurTurnEligibleV1('local-companion-unavailable')).toBe(false);
  });
});

describe('centaur document-change scope', () => {
  it('opens a frozen local window with separate witness and moving anchors', () => {
    expect(window).toEqual({
      runId: 'run-1',
      documentId: openedDocument.id,
      checkpointEpoch: 7,
      startedAtRevision: openedDocument.revision,
      openedAtRevision: openedDocument.revision,
      openedAtDocument: openedDocument,
      humanSteps: 0,
    });
    expect(Object.isFrozen(window)).toBe(true);
  });

  it('reports no exception when no window is open', () => {
    expect(
      centaurDocumentChangeVerdictV1(null, bumpRevision(openedDocument), context),
    ).toBe('not-in-window');
  });

  it('reanchors only a new, forward publication of the same document', () => {
    const next = bumpRevision(openedDocument);
    expect(centaurDocumentChangeVerdictV1(window, next, context)).toBe(
      'reanchor',
    );
    const reanchored = reanchorCentaurEditWindowV1(window, next, context);
    expect(reanchored).toEqual({
      ...window,
      openedAtDocument: next,
      openedAtRevision: next.revision,
      humanSteps: 1,
    });
    expect(reanchored?.startedAtRevision).toBe(openedDocument.revision);
    expect(Object.isFrozen(reanchored)).toBe(true);
  });

  it('a different document id voids the run', () => {
    const foreign = bumpRevision(createBlankDocument(16, 16, 'Foreign'));
    expect(centaurDocumentChangeVerdictV1(window, foreign, context)).toBe(
      'void-run',
    );
  });

  it('a change while executing voids the run', () => {
    expect(
      centaurDocumentChangeVerdictV1(window, bumpRevision(openedDocument), {
        ...context,
        stage: 'executing',
      }),
    ).toBe('void-run');
  });

  it('a mismatched run id or checkpoint epoch voids the run', () => {
    const next = bumpRevision(openedDocument);
    expect(
      centaurDocumentChangeVerdictV1(window, next, {
        ...context,
        runId: 'run-2',
      }),
    ).toBe('void-run');
    expect(
      centaurDocumentChangeVerdictV1(window, next, {
        ...context,
        checkpointEpoch: 8,
      }),
    ).toBe('void-run');
  });

  it('a null document or the original object voids the run', () => {
    expect(centaurDocumentChangeVerdictV1(window, null, context)).toBe(
      'void-run',
    );
    expect(
      centaurDocumentChangeVerdictV1(window, openedDocument, context),
    ).toBe('void-run');
  });

  it('a non-forward revision voids the run', () => {
    const replacement = { ...openedDocument };
    const backward = { ...openedDocument, revision: openedDocument.revision - 1 };
    expect(centaurDocumentChangeVerdictV1(window, replacement, context)).toBe(
      'void-run',
    );
    expect(centaurDocumentChangeVerdictV1(window, backward, context)).toBe(
      'void-run',
    );
  });

  it('reanchors between edits so direction stays monotonic', () => {
    const revisionThree = { ...openedDocument, revision: 3 };
    const reanchored = reanchorCentaurEditWindowV1(
      window,
      revisionThree,
      context,
    );
    expect(reanchored).not.toBeNull();
    const revisionTwo = { ...openedDocument, revision: 2 };
    expect(
      centaurDocumentChangeVerdictV1(reanchored, revisionTwo, context),
    ).toBe('void-run');
  });

  it('refuses to manufacture an anchor for a voiding change', () => {
    expect(reanchorCentaurEditWindowV1(window, null, context)).toBeNull();
  });
});
