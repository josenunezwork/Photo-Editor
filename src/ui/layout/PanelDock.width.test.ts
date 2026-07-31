import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const dockSource = readFileSync(resolve(import.meta.dirname, 'PanelDock.tsx'), 'utf8');
const panelSource = readFileSync(resolve(import.meta.dirname, '../primitives/Panel.tsx'), 'utf8');

describe('Pro panel dock width containment', () => {
  it('constrains every vertical ScrollArea layer to the fixed dock width', () => {
    expect(dockSource).toContain('className="grid min-h-0 min-w-0 w-full overflow-hidden border-l');
    expect(dockSource).toContain('className="flex min-h-0 min-w-0 w-full flex-col overflow-hidden" data-pro-dock-group={name}');
    expect(dockSource).toContain('className="min-h-0 min-w-0 w-full flex-1 overflow-hidden"');
    expect(dockSource).toContain('[&>div]:!block [&>div]:min-w-0 [&>div]:w-full');
    expect(panelSource).toContain('className="min-h-0 min-w-0 w-full border-b');
    expect(panelSource).toContain('className="min-h-0 min-w-0 w-full" hidden={collapsed}');
  });
});
