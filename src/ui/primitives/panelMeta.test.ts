import { describe, expect, it } from 'vitest';

import { panelHeaderBadgeClassName, panelHeaderToggleMeta } from './Panel';

describe('panelHeaderToggleMeta', () => {
  it('labels collapsed and expanded panel headers as actions', () => {
    expect(panelHeaderToggleMeta('Layers', true, undefined, 'MacIntel')).toEqual({
      ariaLabel: 'Expand Layers panel',
      tooltip: 'Expand Layers (⌥-click: only this panel)',
    });
    expect(panelHeaderToggleMeta('Layers', false, undefined, 'MacIntel')).toEqual({
      ariaLabel: 'Collapse Layers panel',
      tooltip: 'Collapse Layers (⌥-click: only this panel)',
    });
    expect(panelHeaderToggleMeta('Layers', false, undefined, 'Win32').tooltip).toBe('Collapse Layers (Alt-click: only this panel)');
  });

  it('includes live badge context in the panel header affordance', () => {
    expect(
      panelHeaderToggleMeta('History', false, {
        ariaLabel: '3 undo states and 1 redo state',
        tooltip: '3 undo states and 1 redo state',
      }, 'MacIntel'),
    ).toEqual({
      // The counts stay in the accessible name only; the tooltip does not repeat them.
      ariaLabel: 'Collapse History panel. 3 undo states and 1 redo state',
      tooltip: 'Collapse History (⌥-click: only this panel)',
    });
  });
});

describe('panelHeaderBadgeClassName', () => {
  it('maps badge tones to stable visual classes', () => {
    expect(panelHeaderBadgeClassName('active')).toContain('border-accent-muted');
    expect(panelHeaderBadgeClassName('muted')).toContain('text-muted');
    expect(panelHeaderBadgeClassName('neutral')).toContain('text-secondary');
    expect(panelHeaderBadgeClassName()).toBe(panelHeaderBadgeClassName('neutral'));
  });

  it('keeps badge labels bounded inside compact panel headers', () => {
    const className = panelHeaderBadgeClassName('active');

    expect(className).toContain('max-w-[96px]');
    expect(className).toContain('truncate');
    expect(className).toContain('shrink-0');
  });
});
