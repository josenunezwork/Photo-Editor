import { describe, expect, it } from 'vitest';
import { CALIBRATED_PRIMITIVE_CALIBRATION } from '@/lib/automation/generalImage/reviewContract';
import { replaySavedV3Live4Drafts } from './replayV3Live4Review';

const SAVED_V3LIVE4_DIR = '/Users/josenunez/.gimpshop-worktrees/cx-v3live4/.tmp/v3live4-score/frontier-dev-v2';

describe('replaySavedV3Live4Drafts', () => {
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
