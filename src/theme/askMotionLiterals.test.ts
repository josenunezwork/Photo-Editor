import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');

describe('Ask surfaces take their durations from the motion tokens', () => {
  it('spells no literal 120/160/240 ms in the stage, thread and energy sheets', () => {
    for (const file of [
      'src/ui/automation/agentRun/creative/partner/askStage.css',
      'src/ui/automation/agentRun/creative/partner/askThread.css',
      'src/theme/energy.css',
    ]) {
      expect(readFileSync(resolve(root, file), 'utf8'), file).not.toMatch(/(?<![\w.-])(?:120|160|240)ms/u);
    }
    expect(readFileSync(resolve(root, 'src/ui/automation/agentRun/creative/partner/askStage.css'), 'utf8')).toContain('opacity var(--mo-swap) var(--ease-out)');
  });
});
