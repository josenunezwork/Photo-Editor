import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');

describe('Ask surfaces take their durations from the motion tokens', () => {
  it('spells no literal 120/160/240 ms in the thread and energy sheets', () => {
    for (const file of [
      'src/ui/automation/agentRun/creative/partner/askThread.css',
      'src/theme/energy.css',
    ]) {
      expect(readFileSync(resolve(root, file), 'utf8'), file).not.toMatch(/(?<![\w.-])(?:120|160|240)ms/u);
    }
  });

  it('fades the marked-area overlay on --mo-swap, not a 200 ms literal', () => {
    const source = readFileSync(resolve(root, 'src/ui/automation/agentRun/creative/partner/area/AskAreaCanvasOverlay.tsx'), 'utf8');
    expect(source).not.toContain('duration-200');
    expect(source).toContain('transition-opacity duration-[var(--mo-swap)] ease-out');
  });
});
