import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const menu = readFileSync(new URL('../layout/MenuBar.tsx', import.meta.url), 'utf8');
const warmedDialogs = readFileSync(new URL('./menuBarDialogs.ts', import.meta.url), 'utf8');

describe('Color Range first use', () => {
  it('keeps its calculation out of the idle-warmed dialog group and retains its own mount latch', () => {
    expect(warmedDialogs).not.toContain('ColorRangeDialogHost');
    expect(menu).toContain("await import('@/ui/dialogs/ColorRangeDialogHost')");
    expect(menu).toContain('if (colorRangeDialogOpen) setColorRangeDialogMounted(true)');
    expect(menu).toContain('{colorRangeDialogOpen || colorRangeDialogMounted ? <ColorRangeDialog');
  });
});
