import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  AUTOMATION_ISOLATION_GUARD_CLASS,
  recoveryDialogSurfaceStyle,
  shouldRestoreRecoveryReloadFocus,
  shouldBlockAutomationIsolationKey,
} from './AppShell';

describe('automation isolation guard', () => {
  it('keeps the visual notice below automation UI and out of the pointer route', () => {
    expect(AUTOMATION_ISOLATION_GUARD_CLASS).toContain('pointer-events-none');
    expect(AUTOMATION_ISOLATION_GUARD_CLASS).toContain('z-30');
  });

  it('always leaves Tab navigation available while holding normal editor keys', () => {
    expect(shouldBlockAutomationIsolationKey({ key: 'Tab', target: null })).toBe(false);
    expect(shouldBlockAutomationIsolationKey({ key: 'z', target: null })).toBe(true);
  });

  it('keeps the nested reload confirmation honest about staying blocked and its higher stacking layer', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/ui/layout/AppShell.tsx'), 'utf8');
    expect(source).toContain('If you stay, this browser session remains open but editing remains blocked.');
    expect(source).toContain('Reload restarts GIMPshop Web; it does not recover the automation.');
    expect(source).toContain('cancelLabel="Stay Blocked"');
    expect(source).toContain('overlayClassName="z-[110]"');
    expect(source).toContain('surfaceClassName="z-[110]"');
  });

  it('keeps all editor chrome inert while a document tab is opening or restoring', () => {
    const shellSource = readFileSync(resolve(process.cwd(), 'src/ui/layout/AppShell.tsx'), 'utf8');
    const canvasSource = readFileSync(resolve(process.cwd(), 'src/ui/canvas/CanvasView.tsx'), 'utf8');
    expect(shellSource).toContain("chrome.dataset.documentTabsBusy === 'true'");
    expect(canvasSource).toContain("chrome.dataset.documentTabsBusy = 'true'");
    expect(canvasSource).toContain("chrome.setAttribute('inert', '')");
    expect(canvasSource).toContain('blockUserInputDuringTabTransition');
    expect(canvasSource).toContain('isAutomationWorkspaceTarget(event.target)');
    expect(canvasSource).toContain('isLocalBlobDownloadActivation(event)');
    expect(canvasSource).toContain("'keydown'");
    expect(canvasSource).toContain("'paste'");
    const blockedEventsStart = canvasSource.indexOf('const blockedEvents = [');
    const blockedEventsEnd = canvasSource.indexOf('] as const;', blockedEventsStart);
    expect(blockedEventsStart).toBeGreaterThan(-1);
    expect(blockedEventsEnd).toBeGreaterThan(blockedEventsStart);
    expect(canvasSource.slice(blockedEventsStart, blockedEventsEnd)).not.toContain("'keyup'");
    expect(canvasSource).toContain('retainBusyOnSuccess');
    expect(canvasSource).toContain('deferHeavyWorkRef.current.size > 0');
  });

  it('keeps a recovery dialog within a 12px physical margin at 200% root zoom', () => {
    expect(recoveryDialogSurfaceStyle(375, 812, 2)).toEqual({ width: 175.5, maxHeight: 394 });
    expect(recoveryDialogSurfaceStyle(375, 812, 1)).toEqual({ width: 351, maxHeight: 788 });
    expect(recoveryDialogSurfaceStyle(1440, 1000, 1)).toEqual({ width: 420, maxHeight: 976 });
  });

  it('restores the recovery reload action only after its nested confirmation closes', () => {
    expect(shouldRestoreRecoveryReloadFocus(true, true, true)).toBe(false);
    expect(shouldRestoreRecoveryReloadFocus(false, false, true)).toBe(false);
    expect(shouldRestoreRecoveryReloadFocus(false, true, false)).toBe(false);
    expect(shouldRestoreRecoveryReloadFocus(false, true, true)).toBe(true);
  });

  it('keeps the narrow Inspector dock mounted but inert and hidden while closed', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/ui/layout/AppShell.tsx'), 'utf8');
    expect(source).toContain('<NarrowPanelDockSheet\n                      onClose={closeNarrowPanelSheet}\n                      open={narrowPanelSheetOpen}');
    expect(source).toContain('data-narrow-panel-sheet={open ? \'open\' : \'closed\'}');
    expect(source).toContain("open ? 'animate-slide-up-fade' : 'pointer-events-none invisible'");
    expect(source).toContain("else content.setAttribute('inert', '');");
    expect(source).toContain('min-h-11 items-center gap-1.5');
  });

});
