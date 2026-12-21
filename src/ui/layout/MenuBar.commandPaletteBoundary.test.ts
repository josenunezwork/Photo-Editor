import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const menuBarSource = readFileSync(resolve(process.cwd(), 'src/ui/layout/MenuBar.tsx'), 'utf8');
const bundlePolicySource = readFileSync(resolve(process.cwd(), 'scripts/check-bundle-budget.ts'), 'utf8');
const contextualActionBarSource = readFileSync(resolve(process.cwd(), 'src/lib/shell/contextualActionBar.ts'), 'utf8');

describe('MenuBar command palette boundary', () => {
  it('keeps palette ranking and presentation out of the boot graph while retaining the launcher core', () => {
    expect(menuBarSource).toContain("from '@/lib/command/commandPaletteCore'");
    expect(menuBarSource).not.toContain("from '@/ui/layout/CommandPalette';");
    expect(menuBarSource).toContain("import('@/ui/layout/CommandPalette')");
    expect(menuBarSource).toContain('<Suspense fallback=');
    // The loading line names the dialog by its title.
    expect(menuBarSource).toContain('>Opening Search Commands…</p>');
    expect(menuBarSource).not.toContain('Opening command palette');
  });

  it('keeps the curated synonym table off the boot path while the merge stays eager', () => {
    // ~24 kB of pure search data behind a first-use import: measured
    // 530.94 -> 524.77 kB gzip boot when MenuBar stopped importing it eagerly.
    // The merge itself must stay in the eager seam, or importing it drags the
    // table straight back in.
    expect(menuBarSource).not.toContain("from '@/lib/command/commandAliases'");
    expect(menuBarSource).toContain("import('@/lib/command/commandAliases')");
    expect(menuBarSource).toContain("joinCommandKeywords, type PaletteCommand } from '@/lib/command/commandPaletteCore'");
  });

  it('uses the normal asset path, so a cold standalone install caches the first palette open', () => {
    expect(bundlePolicySource).not.toContain("'command-palette-lazy/'");
    expect(bundlePolicySource).not.toContain("'CommandPalette/'");
  });

  it('keeps the shared recent-command ledger eager for contextual actions rather than claiming it as palette-only', () => {
    expect(menuBarSource).toContain('recentCommands.ts` intentionally remains eager');
    expect(contextualActionBarSource).toContain("from '@/lib/recent/recentCommands'");
  });
});
