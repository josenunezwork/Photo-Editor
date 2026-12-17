import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PaletteCommand } from '@/lib/command/commandPalette';
import type { HistogramData } from '@/model/Histogram';
import type { ContextualCommandSuggestion } from './contextualCommands';
import {
  CONTEXTUAL_ACTION_BAR_MAX_ITEMS,
  contextualActionBarDisclosureMeta,
  contextualActionBarItemMetas,
  contextualActionBarMoreActionsMeta,
  contextualActionBarSuggestionCountLabel,
  contextualActionBarVisibilityMeta,
  toolHidesContextualActionBar,
  contextualActionBarAskMeta,
  contextualActionBarSuggestionSlots,
  contextualPreviewPreset,
  loadContextualActionBarCollapsed,
  persistContextualActionBarCollapsed,
  runContextualActionBarSuggestion,
  type ContextualActionBarVisibilityInput,
} from './contextualActionBar';

const visibleInput: ContextualActionBarVisibilityInput = {
  activeToolHidesBar: toolHidesContextualActionBar('move'),
  commandCenterOpen: false,
  experienceMode: 'essentials',
  hasDocument: true,
  suggestionCount: 3,
  zenMode: false,
};

function command(id: string, title: string, shortcut?: string): PaletteCommand {
  return {
    enabled: true,
    group: 'Image',
    id,
    run: vi.fn(),
    ...(shortcut ? { shortcut } : {}),
    title,
  };
}

function suggestion(id: string, title: string, rationale: string, shortcut?: string): ContextualCommandSuggestion {
  return {
    command: command(id, title, shortcut),
    rationale,
  };
}

describe('contextualActionBarVisibilityMeta', () => {
  it('shows the bar for Essentials documents with suggestions outside direct-manipulation tools', () => {
    expect(contextualActionBarVisibilityMeta(visibleInput)).toEqual({ hiddenReason: null, visible: true });
    expect(contextualActionBarVisibilityMeta({ ...visibleInput, activeToolHidesBar: toolHidesContextualActionBar('text') }).visible).toBe(true);
  });

  it('hides the bar outside Essentials or without a document', () => {
    expect(contextualActionBarVisibilityMeta({ ...visibleInput, experienceMode: 'pro' })).toEqual({
      hiddenReason: 'experience-mode',
      visible: false,
    });
    expect(contextualActionBarVisibilityMeta({ ...visibleInput, hasDocument: false })).toEqual({
      hiddenReason: 'no-document',
      visible: false,
    });
  });

  it('hides the bar in Zen mode and while crop or transform owns the canvas', () => {
    expect(contextualActionBarVisibilityMeta({ ...visibleInput, zenMode: true }).hiddenReason).toBe('zen-mode');
    expect(contextualActionBarVisibilityMeta({ ...visibleInput, activeToolHidesBar: toolHidesContextualActionBar('crop') }).hiddenReason).toBe('direct-manipulation');
    expect(contextualActionBarVisibilityMeta({ ...visibleInput, activeToolHidesBar: toolHidesContextualActionBar('transform') }).hiddenReason).toBe('direct-manipulation');
  });

  it('gets out of the way while the command palette is open', () => {
    expect(contextualActionBarVisibilityMeta({ ...visibleInput, commandCenterOpen: true })).toEqual({
      hiddenReason: 'command-center',
      visible: false,
    });
  });

  it('requires at least one finite suggestion', () => {
    expect(contextualActionBarVisibilityMeta({ ...visibleInput, suggestionCount: 0 }).hiddenReason).toBe('no-suggestions');
    expect(contextualActionBarVisibilityMeta({ ...visibleInput, suggestionCount: -1 }).visible).toBe(false);
    expect(contextualActionBarVisibilityMeta({ ...visibleInput, suggestionCount: Number.NaN }).visible).toBe(false);
  });
});

describe('contextualActionBarItemMetas', () => {
  it('preserves canonical suggestions and commands while emphasizing the first action', () => {
    const first = suggestion('editor.image.auto-contrast', 'Auto Contrast', 'Improve light and contrast non-destructively.', 'A');
    const second = suggestion('preset:look:vivid', 'Apply Vivid Look', 'Try a polished color look');
    const metas = contextualActionBarItemMetas([first, second]);

    expect(metas).toHaveLength(2);
    expect(metas[0]?.suggestion).toBe(first);
    expect(metas[0]).toMatchObject({
      ariaLabel: 'Run Auto Contrast. Improve light and contrast non-destructively. Shortcut A.',
      emphasis: 'primary',
      id: 'editor.image.auto-contrast',
      label: 'Auto Contrast',
      shortcut: 'A',
      tooltip: 'Improve light and contrast non-destructively (A)',
    });
    expect(metas[1]).toMatchObject({
      emphasis: 'secondary',
      shortcut: null,
      tooltip: 'Try a polished color look',
    });
  });

  it('describes the outcome without repeating the visible label', () => {
    const source = suggestion('preset:look:vivid', 'Apply Vivid Cinematic Look', 'Try a polished color look');
    const [meta] = contextualActionBarItemMetas([source]);

    expect(meta?.tooltip).toBe('Try a polished color look');
  });

  it('mentions hovering only for previewable suggestions', () => {
    const base = suggestion('editor.image.auto-contrast', 'Auto Contrast', 'Balance light and contrast.');
    expect(contextualActionBarItemMetas([{ ...base, preview: { kind: 'auto-contrast' } }])[0]?.tooltip)
      .toBe('Balance light and contrast · Hover to preview');
    expect(contextualActionBarItemMetas([base])[0]?.tooltip).not.toContain('Hover');
  });

  it('caps visible action metadata at three without mutating input', () => {
    const suggestions = [
      suggestion('a', 'A', 'A'),
      suggestion('b', 'B', 'B'),
      suggestion('c', 'C', 'C'),
      suggestion('d', 'D', 'D'),
    ];
    const snapshot = [...suggestions];
    const metas = contextualActionBarItemMetas(suggestions);

    expect(CONTEXTUAL_ACTION_BAR_MAX_ITEMS).toBe(3);
    expect(metas.map((meta) => meta.id)).toEqual(['a', 'b', 'c']);
    expect(metas.map((meta) => meta.emphasis)).toEqual(['primary', 'secondary', 'secondary']);
    expect(suggestions).toEqual(snapshot);
  });

  it('supplies accessible fallback rationale without changing the suggestion', () => {
    const source = suggestion('a', 'Auto Contrast', '   ');
    const [meta] = contextualActionBarItemMetas([source]);

    expect(meta?.tooltip).toBe('Suggested for the current editor state');
    expect(meta?.ariaLabel).toBe('Run Auto Contrast. Suggested for the current editor state.');
    expect(source.rationale).toBe('   ');
  });

  it('uses outcome-first display copy without changing the canonical command', () => {
    const source = {
      ...suggestion('editor.window.focus-properties-panel', 'Focus Inspector Panel', 'Edit content and type'),
      label: 'Edit Text',
    };
    const [meta] = contextualActionBarItemMetas([source]);

    expect(meta?.label).toBe('Edit Text');
    expect(meta?.ariaLabel).toBe('Run Edit Text. Edit content and type.');
    expect(meta?.suggestion.command.title).toBe('Focus Inspector Panel');
  });
});

describe('contextualActionBarMoreActionsMeta', () => {
  it('builds count- and shortcut-aware command-center metadata', () => {
    expect(contextualActionBarMoreActionsMeta(357, 'Cmd+K')).toEqual({
      ariaLabel: 'Open command palette for more actions, 357 commands, shortcut Cmd+K',
      tooltip: 'Search 357 commands in the command palette (Cmd+K)',
    });
  });

  it('normalizes missing count and shortcut context', () => {
    expect(contextualActionBarMoreActionsMeta(Number.NaN, '  ')).toEqual({
      ariaLabel: 'Open command palette for more actions, all commands',
      tooltip: 'Search all commands in the command palette',
    });
  });
});

describe('contextualActionBarSuggestionCountLabel', () => {
  it('uses grammatical singular and plural collapsed labels', () => {
    expect(contextualActionBarSuggestionCountLabel(1)).toBe('1 next action');
    expect(contextualActionBarSuggestionCountLabel(3)).toBe('3 next actions');
    expect(contextualActionBarSuggestionCountLabel(Number.NaN)).toBe('0 next actions');
  });
});

describe('contextualActionBarDisclosureMeta', () => {
  it('describes the collapse action while suggestions are expanded', () => {
    expect(contextualActionBarDisclosureMeta(false, 3)).toEqual({
        ariaLabel: 'Hide contextual actions',
      label: 'Hide',
      nextCollapsed: true,
      tooltip: 'Collapse suggested actions to a compact control',
    });
  });

  it('describes the show action while suggestions are collapsed', () => {
    expect(contextualActionBarDisclosureMeta(true, 3)).toEqual({
      ariaLabel: 'Show contextual actions, 3 next actions',
      label: '3 next actions',
      nextCollapsed: false,
      tooltip: 'Show suggested actions for the current document',
    });
  });

  it('keeps each visible label inside its own accessible name', () => {
    // WCAG 2.5.3. The label is what the button renders, so a speech-input user
    // saying the words they can see must match the name assistive tech reports.
    for (const collapsed of [true, false]) {
      for (const count of [0, 1, 3]) {
        const meta = contextualActionBarDisclosureMeta(collapsed, count);

        expect(meta.ariaLabel.toLowerCase()).toContain(meta.label.toLowerCase());
      }
    }
  });
});

describe('runContextualActionBarSuggestion', () => {
  it('records the canonical command id before running synchronously', () => {
    const events: string[] = [];
    const source = suggestion('editor.layer.center-text-in-canvas', 'Center Text in Canvas', 'Balance the layout');
    source.command.run = () => events.push('run');

    const ran = runContextualActionBarSuggestion(source, {
      load: () => {
        events.push('load');
        return ['editor.file.open'];
      },
      persist: (ids) => events.push('persist:' + ids.join(',')),
    });

    expect(ran).toBe(true);
    expect(events).toEqual([
      'load',
      'persist:editor.layer.center-text-in-canvas,editor.file.open',
      'run',
    ]);
  });

  it('does nothing when a suggestion becomes disabled', () => {
    const source = suggestion('editor.file.save-project', 'Save Project', 'Save the document');
    const load = vi.fn<() => readonly string[]>();
    const persist = vi.fn<(ids: readonly string[]) => void>();

    source.command.enabled = false;

    expect(runContextualActionBarSuggestion(source, { load, persist })).toBe(false);
    expect(load).not.toHaveBeenCalled();
    expect(persist).not.toHaveBeenCalled();
    expect(source.command.run).not.toHaveBeenCalled();
  });
});

describe('contextual action bar collapse persistence', () => {
  const STORAGE_KEY = 'gimpshop:contextualActionBarCollapsed';

  function memoryStorage(seed: Record<string, string> = {}) {
    const values = new Map(Object.entries(seed));

    return {
      store: values,
      storage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => { values.set(key, value); },
      },
    };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('round-trips a hidden strip so a reload does not put it back over the photo', () => {
    const { storage, store } = memoryStorage();
    vi.stubGlobal('localStorage', storage);

    persistContextualActionBarCollapsed(true);
    expect(store.get(STORAGE_KEY)).toBe('true');
    expect(loadContextualActionBarCollapsed()).toBe(true);

    persistContextualActionBarCollapsed(false);
    expect(store.get(STORAGE_KEY)).toBe('false');
    expect(loadContextualActionBarCollapsed()).toBe(false);
  });

  it('leaves a fresh profile expanded when the key has never been written', () => {
    vi.stubGlobal('localStorage', memoryStorage().storage);

    expect(loadContextualActionBarCollapsed()).toBe(false);
  });

  it.each(['', 'TRUE', '1', 'yes', '{"collapsed":true}'])('treats the malformed value %j as expanded', (raw) => {
    vi.stubGlobal('localStorage', memoryStorage({ [STORAGE_KEY]: raw }).storage);

    expect(loadContextualActionBarCollapsed()).toBe(false);
  });

  it('stays expanded and stays silent when storage itself throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('SecurityError'); },
      setItem: () => { throw new Error('QuotaExceededError'); },
    });

    expect(loadContextualActionBarCollapsed()).toBe(false);
    expect(() => persistContextualActionBarCollapsed(true)).not.toThrow();
  });

  it('works where there is no storage at all', () => {
    vi.stubGlobal('localStorage', undefined);

    expect(loadContextualActionBarCollapsed()).toBe(false);
    expect(() => persistContextualActionBarCollapsed(true)).not.toThrow();
  });
});

describe('MAGIC2 N3 — the Ask slot', () => {
  it('reads Ask… on the whole photo and Ask About This Area… with a selection', () => {
    const photo = contextualActionBarAskMeta(false);
    const area = contextualActionBarAskMeta(true);

    expect(photo.label).toBe('Ask…');
    expect(area.label).toBe('Ask About This Area…');
    // Label in Name: the printed words open the accessible name.
    expect(photo.ariaLabel.startsWith(photo.label)).toBe(true);
    expect(area.ariaLabel.startsWith(area.label)).toBe(true);
    expect(area.tooltip).toContain('selected area');
    expect(photo.tooltip).toContain('this photo');
  });

  it('takes the last of the three suggestion seats only while it is shown', () => {
    expect(contextualActionBarSuggestionSlots(true)).toBe(CONTEXTUAL_ACTION_BAR_MAX_ITEMS - 1);
    expect(contextualActionBarSuggestionSlots(false)).toBe(CONTEXTUAL_ACTION_BAR_MAX_ITEMS);
  });
});

describe('MAGIC2 N2 — contextualPreviewPreset', () => {
  function histogram(sampleCount: number): HistogramData {
    const bins = new Uint32Array(256);
    if (sampleCount > 0) {
      bins[64] = sampleCount / 2;
      bins[192] = sampleCount / 2;
    }
    return { bins: 256, blue: bins, green: bins, luminance: bins, max: sampleCount / 2, red: bins, sampleCount };
  }

  it('auditions a shipped look as the look itself', () => {
    const capture = vi.fn();
    const preset = contextualPreviewPreset({ kind: 'look', presetId: 'vivid' }, capture);

    expect(preset?.id).toBe('vivid');
    expect(capture).not.toHaveBeenCalled();
    expect(contextualPreviewPreset({ kind: 'look', presetId: 'no-such-look' }, capture)).toBeNull();
  });

  it('auditions Auto Contrast as the one Levels node the command would append', () => {
    const preset = contextualPreviewPreset({ kind: 'auto-contrast' }, () => histogram(1000));

    expect(preset?.nodes).toHaveLength(1);
    expect(preset?.nodes[0]?.type).toBe('levels');
    expect(preset?.nodes[0]?.params?.['levels']).toBeTruthy();
  });

  it('does not audition Auto Contrast without a usable histogram', () => {
    expect(contextualPreviewPreset({ kind: 'auto-contrast' }, () => null)).toBeNull();
    expect(contextualPreviewPreset({ kind: 'auto-contrast' }, () => undefined)).toBeNull();
    expect(contextualPreviewPreset({ kind: 'auto-contrast' }, () => histogram(0))).toBeNull();
  });
});
