import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { codeOnly } from '@/test/sourceText';

import { LOCAL_REGION_CLEANUP_MAX_REGIONS } from './localRegionCountBound';
import { LOCAL_REGION_CLEANUP_MAX_REGIONS as UI_MODEL_MAX_REGIONS } from '@/ui/automation/agentRun/autopilot/regions/localRegionCleanupModel';

describe('marked-region rectangle bound', () => {
  it('pins the reviewed eight-rectangle envelope', () => {
    expect(LOCAL_REGION_CLEANUP_MAX_REGIONS).toBe(8);
  });

  it('is the value the region UI model re-exports, not a second copy', () => {
    expect(UI_MODEL_MAX_REGIONS).toBe(LOCAL_REGION_CLEANUP_MAX_REGIONS);
    // `toBe` on a number cannot tell a re-export from a re-typed 8, so the
    // model's code is read: it imports the bound and declares no value of its own.
    const model = codeOnly(readFileSync(
      join(process.cwd(), 'src', 'ui', 'automation', 'agentRun', 'autopilot', 'regions', 'localRegionCleanupModel.ts'),
      'utf8',
    ));
    expect(model).toContain("from '@/lib/automation/spatial/localRegionCountBound'");
    expect(model).not.toMatch(/LOCAL_REGION_CLEANUP_MAX_REGIONS\s*=/u);
  });
});
