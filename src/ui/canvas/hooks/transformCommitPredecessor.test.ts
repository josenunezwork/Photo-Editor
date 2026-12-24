/**
 * IMP47 defect pins — un-undoable preview-publishing drag commits.
 *
 * The real gesture needs pointer capture and a canvas (the e2e canary's
 * "transform corner and edge drags warp a layer non-destructively and undo
 * exactly" drives it with CDP input); the store-level fence semantics are
 * proven in `src/state/editorStore.previewCommitPredecessor.test.ts`. What
 * can rot silently is the WIRING: each preview publish must stay on the exact
 * object-identity lineage owned by its gesture, and each commit must claim
 * that exact final preview before rebasing the drag-start predecessor. An id
 * or revision-only check is either unsafe or rejects legitimate previews.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'useCanvasInteraction.ts'),
  'utf8',
);

describe('preview-publishing drag commit wiring', () => {
  it('publishes a drag frame only over the exact predecessor or prior owned preview', () => {
    expect(source).toContain('const expectedLive = lineage?.before === pending.before');
    expect(source).toContain('if (live !== expectedLive)');
    expect(source).toContain('current: pending.next');
  });

  it('claims only the exact final preview object before rebasing the predecessor', () => {
    const claim = source.slice(source.indexOf('const claimDragPreviewForCommit'));
    const identityGuard = claim.indexOf('lineage?.before !== before || lineage.current !== live');
    const rebase = claim.indexOf('previewDocument(before)');
    const returnPreview = claim.indexOf('return live');

    expect(identityGuard).toBeGreaterThan(-1);
    expect(rebase).toBeGreaterThan(identityGuard);
    expect(returnPreview).toBeGreaterThan(rebase);
    expect(claim.slice(0, returnPreview)).not.toContain('live.revision');
  });

  it('commits the quad drag from the claimed final preview', () => {
    const commit = source.slice(source.indexOf('const commitQuadTransform'), source.indexOf('const commitSetTransform'));
    expect(commit.indexOf('const after = claimDragPreviewForCommit(draft.before)'))
      .toBeLessThan(commit.indexOf('const unchanged ='));
    expect(commit).toContain('if (after && !unchanged)');
    expect(commit).toContain('commitDocumentChange(label, draft.before, after)');
    expect(commit).not.toContain('draft.corners');
  });

  it('commits a set drag only when its last preview is still the live document', () => {
    const commit = source.slice(source.indexOf('const commitSetTransform'), source.indexOf('const commitActiveTransform'));
    expect(commit).toContain('const claimed = claimDragPreviewForCommit(draft.before)');
    expect(commit).toContain('const map = claimed &&');
    expect(commit).not.toContain('draft.corners');
  });

  it('commits the move drag from the claimed final preview', () => {
    expect(source).toMatch(
      /const ownedAfter = claimDragPreviewForCommit\(move\.before\);\s*if \(ownedAfter\)/,
    );
    // The same preview, with the selection's outline carried along.
    expect(source).toMatch(/commitDocumentChange\([^;]+move\.before,\s*withCarriedSelection\(move\.before, ownedAfter, [^;]+\);/);
  });

  it('restores cancelled transforms only while the gesture still owns live state', () => {
    const restore = source.slice(source.indexOf('const restoreDragStartDocument'));
    expect(restore).toContain('lineage?.before !== before || lineage.current !== live');
    expect(source).not.toContain('republishDragStartDocument');
  });
});
