import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CALIBRATED_PRIMITIVE_CALIBRATION } from '@/lib/automation/generalImage/reviewContract';
import { replaySavedV3Live4Drafts } from './replayV3Live4Review';

// This test replays one historical archive: the 20 saved drafts of the v3live4 frontier-dev-v2
// run (evaluation.json, per-run receipts and result images), and its exact counts describe that
// run alone. The archive lived in a worktree that has since been deleted and was never committed,
// so no small fixture can reproduce it. Point V3LIVE4_ARCHIVE_DIR at a restored
// copy to run it; otherwise it is skipped rather than reading files outside the repository.
const SAVED_V3LIVE4_DIR = process.env.V3LIVE4_ARCHIVE_DIR ?? '';
const archivePresent = SAVED_V3LIVE4_DIR !== '' && existsSync(join(SAVED_V3LIVE4_DIR, 'evaluation.json'));

describe.skipIf(!archivePresent)('replaySavedV3Live4Drafts (needs V3LIVE4_ARCHIVE_DIR: one-off historical archive)', () => {
  it('replays saved v3live4 drafts offline with the shipped CALIBRATED_PRIMITIVE_CALIBRATION table', async () => {
    const summary = await replaySavedV3Live4Drafts({
      v3live4Dir: SAVED_V3LIVE4_DIR,
      newCalibration: CALIBRATED_PRIMITIVE_CALIBRATION,
    });

    expect(summary.totalDrafts).toBe(20);
    expect(summary.savedCleanTotal).toBe(11);
    expect(summary.savedWrongClean).toBe(4);
    expect(summary.savedLookTotal).toBe(8);
    expect(summary.oldLookWithGating).toBe(0);
    expect(summary.newLookWithGating).toBeGreaterThanOrEqual(1);
    expect(summary.falseCleanWithCropCoverage).toBe(4);
    expect(summary.expectedWrongCleanRateAfter).not.toBeNull();
    expect(summary.expectedWrongCleanRateAfter!).toBeLessThan(summary.wrongCleanRateBefore!);
    for (const row of summary.rows) {
      if (row.savedVerdictState === 'look') {
        expect(row.concreteRepairRungs.length).toBeGreaterThan(0);
      }
    }
  });
});
