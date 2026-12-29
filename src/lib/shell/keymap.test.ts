import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  SHORTCUTS,
  TOOL_SHORTCUTS,
  adjacentLayerId,
  OPACITY_DIGIT_CHORD_MS,
  applyFlowKey,
  applyOpacityKey,
  ariaKeyShortcut,
  blendModeKeyDirection,
  cycleBlendModeKey,
  type OpacityDigitChord,
  brushHardnessKeyPatch,
  brushKeyAdjustment,
  brushKeyPatch,
  brushSizeStep,
  clampBrushSize,
  currentPlatformLabel,
  editorKeymapAllowedInHub,
  isCommandPaletteShortcut,
  isEditableTarget,
  isTextEntryTarget,
  isGridNavigationBoundary,
  isLocalShortcutBoundary,
  isAutomationWorkspaceTarget,
  shouldIgnoreGlobalEditorKeymapEvent,
  shortcutDisplayLabel,
  shortcutPlatform,
  toolForKey,
  type HubKeymapEvent,
} from './keymap';
import {
  KEYBOARD_SHORTCUT_SECTIONS,
  countShortcutRows,
  filterShortcutSections,
  shortcutSearchEmptyState,
} from './shortcutHelp';
import { CULL_SHORTCUT_HINTS } from './cullShortcutHints';
import { COMMAND_PALETTE_SHORTCUT_HINTS } from './commandPaletteShortcutHints';
import { BRUSH_SIZE_MAX, BRUSH_SIZE_MIN, LIQUIFY_SIZE_MAX, LIQUIFY_SIZE_MIN, toolSliderMeta } from './toolOptionControls';
// Not restated here: a hand-copied ToolId list is exactly the kind of second registry
// IMP53 removed, and it would go stale the next time a tool is added.
import { TOOL_IDS, toolDefinition, toolHasFamily } from '@/model/toolRegistry';
import { createBlankDocument } from '@/model/Document';
import type { ToolId } from '@/model/EditorValueTypes';
import { arrowStepDelta, stepNumericValue } from './scrub';
import { nextZoomPercent } from './viewportZoom';
import { noteCanvasDraft, registerCanvasDraftUndo } from './canvasDraftUndo';
import { stepExportByteLimitDraft } from '@/ui/dialogs/exportByteLimitModel';
import { parseShapeDraft, SHAPE_FEATHER_MAX, stepShapeSelectionField } from '@/ui/layout/shape-selection-lazy/shapeSelectionModel';
import { useEditorStore } from '@/state/editorStore';


describe('SHORTCUTS', () => {
  it('exposes the documented command bindings', () => {
    expect(SHORTCUTS.undo).toBe('Cmd+Z');
    expect(SHORTCUTS.ask).toBe('Cmd+/');
    expect(SHORTCUTS.preferences).toBe('Cmd+,');
    expect(SHORTCUTS.redo).toBe('Shift+Cmd+Z');
    expect(SHORTCUTS.redoAlt).toBe('Ctrl+Y');
    expect(SHORTCUTS.save).toBe('Cmd+S');
    expect(SHORTCUTS.export).toBe('Shift+Cmd+E');
    expect(SHORTCUTS.quickExport).toBe("Shift+Cmd+'");
    expect(SHORTCUTS.copyEditorHandoffPack).toBe('Shift+Cmd+H');
    expect(SHORTCUTS.showRulers).toBe('Cmd+R');
    expect(SHORTCUTS.showGuides).toBe('Cmd+;');
    expect(SHORTCUTS.showPixelGrid).toBe("Cmd+'");
    expect(SHORTCUTS.compareEffects).toBe('Y');
    expect(SHORTCUTS.peekBeforeEffects).toBe('\\');
    expect(SHORTCUTS.swapColors).toBe('X');
    expect(SHORTCUTS.defaultColors).toBe('D');
    // GIMP's Quick Mask binding; platform-neutral (not a Cmd chord).
    expect(SHORTCUTS.quickMask).toBe('Shift+Q');
  });

  it('has a non-empty string for every binding', () => {
    for (const [name, combo] of Object.entries(SHORTCUTS)) {
      expect(typeof combo, `${name} should be a string`).toBe('string');
      expect(combo.length, `${name} should not be empty`).toBeGreaterThan(0);
    }
  });

  it('has unique combos (no two named actions share one chord)', () => {
    const combos = Object.values(SHORTCUTS);
    expect(new Set(combos).size).toBe(combos.length);
  });

  it('separates undo from redo and offers a redo alternative', () => {
    expect(SHORTCUTS.undo).not.toBe(SHORTCUTS.redo);
    expect(SHORTCUTS.redoAlt).not.toBe(SHORTCUTS.redo);
  });
});

describe('TOOL_SHORTCUTS', () => {
  it('binds a key for every ToolId in the union', () => {
    for (const id of TOOL_IDS) {
      expect(TOOL_SHORTCUTS[id], `missing shortcut for ${id}`).toBeTruthy();
    }
  });

  it('does not declare keys for tools outside the union', () => {
    expect(Object.keys(TOOL_SHORTCUTS).sort()).toEqual([...TOOL_IDS].sort());
  });

  it('has a non-empty string for every tool', () => {
    for (const [id, combo] of Object.entries(TOOL_SHORTCUTS)) {
      expect(typeof combo, `${id} should be a string`).toBe('string');
      expect(combo.length, `${id} should not be empty`).toBeGreaterThan(0);
    }
  });

  it('assigns a unique chord to each tool', () => {
    const combos = Object.values(TOOL_SHORTCUTS);
    expect(new Set(combos).size).toBe(combos.length);
  });

  it('matches the keymap actually used by the keydown handler', () => {
    // These are the literal bindings the handler dispatches on (see useGlobalKeymap /
    // toolForKey); keep the published shortcut map in sync with real behavior.
    expect(TOOL_SHORTCUTS.move).toBe('V');
    expect(TOOL_SHORTCUTS.transform).toBe('Cmd+T');
    expect(TOOL_SHORTCUTS.marquee).toBe('M');
    expect(TOOL_SHORTCUTS.lasso).toBe('L');
    expect(TOOL_SHORTCUTS.magneticLasso).toBe('Shift+W');
    expect(TOOL_SHORTCUTS.gradient).toBe('G');
    expect(TOOL_SHORTCUTS.bucket).toBe('Shift+G');
    expect(TOOL_SHORTCUTS.clone).toBe('S');
    expect(TOOL_SHORTCUTS.heal).toBe('J');
    expect(TOOL_SHORTCUTS.liquify).toBe('Shift+L');
    expect(TOOL_SHORTCUTS.dodgeBurn).toBe('O');
    expect(TOOL_SHORTCUTS.sponge).toBe('Shift+O');
    expect(TOOL_SHORTCUTS.blurSharpen).toBe('Shift+U');
    expect(TOOL_SHORTCUTS.smudge).toBe('R');
    expect(TOOL_SHORTCUTS.text).toBe('T');
    expect(TOOL_SHORTCUTS.pen).toBe('P');
    expect(TOOL_SHORTCUTS.shape).toBe('U');
  });

  it('dispatches every non-command tool shortcut through toolForKey', () => {
    const expected = [
      ['v', false, 'move'], ['m', false, 'marquee'], ['l', false, 'lasso'], ['l', true, 'liquify'],
      ['w', false, 'wand'], ['w', true, 'magneticLasso'], ['c', false, 'crop'], ['b', false, 'brush'], ['n', false, 'pencil'],
      ['e', false, 'eraser'], ['g', false, 'gradient'], ['g', true, 'bucket'], ['s', false, 'clone'],
      ['j', false, 'heal'], ['j', true, 'heal'], ['o', false, 'dodgeBurn'], ['o', true, 'sponge'], ['u', true, 'blurSharpen'],
      ['r', false, 'smudge'], ['i', false, 'picker'], ['i', true, 'measure'], ['z', false, 'zoom'], ['h', false, 'hand'],
      ['t', false, 'text'], ['p', false, 'pen'], ['u', false, 'shape'],
    ] as const;
    for (const [key, shift, tool] of expected) {
      expect(toolForKey(key, shift, 'move')).toBe(tool);
    }
    // Free Transform is command-modifier-owned and is verified above via Cmd+T.
  });

  it('reaches every bare-key tool the registry declares', () => {
    // The assertion whose absence let Direct Selection ship an `A` row in the help dialog with no
    // dispatch branch behind it, for the whole life of the tool. Driven off the registry, so a
    // tool added with a key shortcut is covered the moment it is declared.
    // Read through `toolDefinition`, whose return type is the widened `ToolDefinition`: the
    // `as const satisfies` array narrows each entry to its own literal type, so optional fields
    // like `shift` are absent from the entries that do not set them.
    const keyBound = TOOL_IDS.filter((id) => toolDefinition(id).shortcut?.kind === 'key');

    expect(keyBound.length).toBeGreaterThan(20);

    for (const id of keyBound) {
      const shortcut = toolDefinition(id).shortcut;

      if (shortcut?.kind !== 'key') {
        continue;
      }

      // `activeTool` is deliberately a tool that cycles nothing, so the marquee re-press path
      // cannot mask a missing binding.
      expect(toolForKey(shortcut.key, shortcut.shift ?? false, 'hand'), id).toBe(id);
    }
  });

  it('reaches Direct Selection on A, the binding the help dialog has always published', () => {
    expect(TOOL_SHORTCUTS.directSelect).toBe('A');
    expect(toolForKey('a', false, 'hand')).toBe('directSelect');
  });

});

// isEditableTarget relies on browser element constructors plus `closest()` for ARIA widgets.
// Those constructors do not exist in the Node test environment, so install minimal stand-ins.
class StubHTMLElement {
  attributes = new Map<string, string>();
  isContentEditable = false;
  tagName = 'DIV';
  closestResult: StubHTMLElement | null = null;
  closestResolver: ((selector: string) => StubHTMLElement | null) | null = null;
  closestSelector = '';

  closest(selector: string) {
    this.closestSelector = selector;
    return this.closestResolver?.(selector) ?? this.closestResult;
  }

  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string) {
    return this.attributes.has(name);
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
}
class StubHTMLInputElement extends StubHTMLElement {
  tagName = 'INPUT';
  type = 'text';
}
class StubHTMLTextAreaElement extends StubHTMLElement {
  tagName = 'TEXTAREA';
}
class StubHTMLSelectElement extends StubHTMLElement {
  tagName = 'SELECT';
}

interface DomGlobals {
  Element?: unknown;
  HTMLElement?: unknown;
  HTMLInputElement?: unknown;
  HTMLTextAreaElement?: unknown;
  HTMLSelectElement?: unknown;
}

describe('KEYBOARD_SHORTCUT_SECTIONS', () => {
  const helpRows = KEYBOARD_SHORTCUT_SECTIONS.flatMap((section) => section.rows);

  it('documents the real shortcut strings exposed by the keymap', () => {
    for (const shortcut of Object.values(SHORTCUTS)) {
      expect(helpRows.some((row) => row.shortcut === shortcut), shortcut).toBe(true);
    }
  });

  it('documents every tool shortcut, including less common tools', () => {
    for (const shortcut of Object.values(TOOL_SHORTCUTS)) {
      expect(helpRows.some((row) => row.shortcut === shortcut), shortcut).toBe(true);
    }
  });

  it('keeps section and row labels unique enough for stable rendering', () => {
    expect(new Set(KEYBOARD_SHORTCUT_SECTIONS.map((section) => section.title)).size).toBe(KEYBOARD_SHORTCUT_SECTIONS.length);

    for (const section of KEYBOARD_SHORTCUT_SECTIONS) {
      expect(new Set(section.rows.map((row) => row.action)).size).toBe(section.rows.length);
    }
  });

  it('publishes each shortcut record in exactly one section', () => {
    // The sheet once listed the command palette, Keyboard Shortcuts and
    // Project Hub chords in General and again in their own sections. Cull
    // Mode's keys act only inside the cull overlay, so its X (reject) is a
    // different key from the editor's X (swap colors) and is not counted.
    // Ask's keys act only in Ask and its review controls, so its [ and ] are
    // not the brush-size keys either.
    for (const shortcut of [...Object.values(SHORTCUTS), 'F1']) {
      const sections = KEYBOARD_SHORTCUT_SECTIONS
        .filter((section) => section.title !== 'Cull' && section.title !== 'Ask')
        .filter((section) => section.rows.some((row) => row.shortcut === shortcut))
        .map((section) => section.title);

      expect(sections, shortcut).toHaveLength(1);
    }

    const palette = KEYBOARD_SHORTCUT_SECTIONS.find((section) => section.title === 'Search Commands');

    expect(palette?.rows[0]).toEqual({ action: 'Open Search Commands', shortcut: SHORTCUTS.commandPalette });
    // Still found by the words a person types, from its new section.
    for (const query of ['command palette', 'project hub', 'eyedropper', 'keyboard shortcuts']) {
      expect(filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, query).length, query).toBeGreaterThan(0);
    }
  });

  it('documents the Project Hub navigation keys', () => {
    const hub = KEYBOARD_SHORTCUT_SECTIONS.find((section) => section.title === 'Projects');

    expect(hub).toBeDefined();
    expect(hub?.rows).toContainEqual({ action: 'Open or close Projects', shortcut: SHORTCUTS.projectHub });
    expect(hub?.rows.some((row) => row.action === 'Open search result' && row.shortcut === 'Enter')).toBe(true);
  });

  it('documents the canvas and pointer keys no shortcut record carries', () => {
    const canvas = KEYBOARD_SHORTCUT_SECTIONS.find((section) => section.title === 'Canvas and Pointer');

    expect(canvas).toBeDefined();
    // Space, F1 and the Alt-modified pointer gestures are dispatched from
    // `keymap.ts` and `useCanvasInteraction.ts` directly, never through
    // SHORTCUTS/TOOL_SHORTCUTS, so only this section can publish them.
    expect(canvas?.rows.some((row) => row.shortcut.includes('Space'))).toBe(true);
    expect(canvas?.rows.filter((row) => row.shortcut.includes('click')).length).toBeGreaterThanOrEqual(3);
    expect(canvas?.rows.some((row) => row.shortcut === 'Esc')).toBe(true);
    expect(canvas?.rows.some((row) => row.shortcut === 'Enter')).toBe(true);
    expect(canvas?.rows.some((row) => row.shortcut.includes('Arrow'))).toBe(true);

    // F1 sits beside the '?' row it is an alternate for, so the sheet lists
    // the Keyboard Shortcuts entry in one section; '?' stays verbatim.
    const general = KEYBOARD_SHORTCUT_SECTIONS.find((section) => section.title === 'General');

    expect(general?.rows.some((row) => row.shortcut === SHORTCUTS.keyboardShortcuts)).toBe(true);
    expect(general?.rows.some((row) => row.shortcut === 'F1')).toBe(true);
    expect(canvas?.rows.some((row) => row.shortcut === 'F1')).toBe(false);
  });

  it('publishes the Esc row against everything the canvas actually cancels', () => {
    const canvas = KEYBOARD_SHORTCUT_SECTIONS.find((section) => section.title === 'Canvas and Pointer');

    expect(canvas?.rows).toContainEqual({ action: 'Cancel a crop, transform, path, or lasso', shortcut: 'Esc' });
    // `filterShortcutSections` matches published action and shortcut text only,
    // so the widened action string is what makes the row findable at all.
    const lasso = filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, 'lasso').flatMap((section) => section.rows);

    expect(lasso.some((row) => row.shortcut === 'Esc')).toBe(true);
  });

  it('publishes the two-finger gesture the canvas already honours', () => {
    // `viewportForPinch` has been armed on the canvas for as long as touch has
    // worked, and a grep of src and tests for "two fingers" or "pinch to" found
    // only comments: the one way out of a 13% phone view was unnamed.
    const canvas = KEYBOARD_SHORTCUT_SECTIONS.find((section) => section.title === 'Canvas and Pointer');

    expect(canvas?.rows.some((row) => row.shortcut.toLowerCase().includes('two fingers'))).toBe(true);

    // Findable by the word a user would actually type, which is the only way a
    // row in a sheet of 60 is worth publishing at all.
    const pinch = filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, 'pinch').flatMap((section) => section.rows);

    expect(pinch.some((row) => row.shortcut.toLowerCase().includes('two fingers'))).toBe(true);
  });

  it('finds a canvas key for the words a user would search', () => {
    // The user-visible symptom: these queries returned an empty cheat sheet.
    for (const query of ['pan', 'space', 'escape', 'alt', 'nudge', 'f1', 'crop', 'zen']) {
      const rows = filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, query).flatMap((section) => section.rows);

      expect(rows.length, query).toBeGreaterThan(0);
    }
  });

  it('answers the spoken key name as well as the printed chord', () => {
    const escape = filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, 'Escape').flatMap((section) => section.rows);

    expect(escape).toEqual(filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, 'esc').flatMap((section) => section.rows));
    expect(escape.every((row) => row.shortcut.toLowerCase().includes('esc'))).toBe(true);

    expect(filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, 'Option').flatMap((section) => section.rows)).toEqual(
      filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, 'alt').flatMap((section) => section.rows),
    );
  });

  it.each([
    ['resize', SHORTCUTS.imageSize],
    ['resize photo', SHORTCUTS.imageSize],
    ['scale image', SHORTCUTS.imageSize],
    ['resize canvas', SHORTCUTS.canvasSize],
    ['new document', SHORTCUTS.newDocument],
  ])('finds the size shortcut for %s', (query, shortcut) => {
    const rows = filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, query).flatMap(section => section.rows);
    expect(rows.map(row => row.shortcut)).toEqual([shortcut]);
  });

  it.each([
    ['select none', 'Select none (deselect)', SHORTCUTS.selectNone],
    ['deselect', 'Select none (deselect)', SHORTCUTS.selectNone],
    ['group selected layers', 'Group selected layers', SHORTCUTS.groupLayer],
    ['swap colors', 'Swap colors', SHORTCUTS.swapColors],
    ['reset colors', 'Reset colors', SHORTCUTS.defaultColors],
    ['default colors', 'Reset colors', SHORTCUTS.defaultColors],
  ])('matches on-screen labels and aliases for %s', (query, action, shortcut) => {
    const rows = filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, query).flatMap((section) => section.rows);
    expect(rows).toEqual([{ action, shortcut }]);
  });

  it.each(['command palette', 'search commands', 'palette'])('finds the one Search Commands section, opened by its chord, for %s', (query) => {
    const sections = filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, query);
    expect(sections.map((section) => section.title)).toEqual(['Search Commands']);
    expect(sections[0]?.rows[0]).toEqual({ action: 'Open Search Commands', shortcut: SHORTCUTS.commandPalette });
    expect(sections[0]?.rows.map((row) => row.action)).toContain('Close Search Commands');
  });

  it('uses the on-screen Save label in File', () => {
    const file = KEYBOARD_SHORTCUT_SECTIONS.find((section) => section.title === 'File');
    expect(file?.rows).toContainEqual({ action: 'Save', shortcut: SHORTCUTS.save });
  });

  it('sources the Search Commands section from the palette key hints', () => {
    const palette = KEYBOARD_SHORTCUT_SECTIONS.find((section) => section.title === 'Search Commands');

    expect(palette).toBeDefined();
    // The chord that opens the palette leads its section; the rest are the hints.
    const hints = palette?.rows.slice(1);
    expect(palette?.rows[0]?.shortcut).toBe(SHORTCUTS.commandPalette);
    expect(hints).toHaveLength(COMMAND_PALETTE_SHORTCUT_HINTS.length);
    expect(hints?.map((row) => row.action)).toEqual(
      COMMAND_PALETTE_SHORTCUT_HINTS.map((hint) => hint.action),
    );
    expect(hints?.map((row) => row.shortcut)).toEqual(
      COMMAND_PALETTE_SHORTCUT_HINTS.map((hint) => shortcutDisplayLabel(hint.shortcut)),
    );
  });

  it('finds a palette key for the words a user would search', () => {
    // The symptom: searching the sheet for 'pin', 'favorite' or 'result' returned
    // nothing, because these five keys lived only in the palette's own footer.
    const pin = filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, 'pin').flatMap((section) => section.rows);

    expect(pin.some((row) => row.shortcut.includes('Alt+S'))).toBe(true);

    for (const query of ['result', 'palette']) {
      expect(filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, query).flatMap((section) => section.rows).length, query)
        .toBeGreaterThan(0);
    }
  });

  it('publishes the modified Home/End chord, never the bare one', () => {
    // Bare Home/End belong to the text caret under the WAI-ARIA combobox pattern,
    // so a bare row here would publish a binding the palette does not have. The
    // Project Hub's own 'Home / End' row is a different surface and stays.
    const palette = KEYBOARD_SHORTCUT_SECTIONS.find((section) => section.title === 'Search Commands');

    expect(palette?.rows.some((row) => row.shortcut === 'Home / End')).toBe(false);
    expect(palette?.rows.some((row) => row.action === 'Jump to first or last result' && row.shortcut.includes('+Home'))).toBe(true);

    const hub = KEYBOARD_SHORTCUT_SECTIONS.find((section) => section.title === 'Projects');

    expect(hub?.rows).toContainEqual({ action: 'Jump to first or last section', shortcut: 'Home / End' });
  });

  it('sources the Cull section from the cull key hints', () => {
    const cull = KEYBOARD_SHORTCUT_SECTIONS.find((section) => section.title === 'Cull');

    expect(cull).toBeDefined();
    expect(cull?.rows).toEqual([...CULL_SHORTCUT_HINTS]);
    // Fresh row objects, not shared references with the source constant.
    expect(cull?.rows[0]).not.toBe(CULL_SHORTCUT_HINTS[0]);
  });
});

describe('editorKeymapAllowedInHub', () => {
  const base: HubKeymapEvent = { key: '', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
  const evt = (over: Partial<HubKeymapEvent>): HubKeymapEvent => ({ ...base, ...over });

  it('allows the palette, open Ask, new document, open file, hub toggle, and shortcuts help', () => {
    expect(editorKeymapAllowedInHub(evt({ key: 'k', metaKey: true }))).toBe(true);
    expect(editorKeymapAllowedInHub(evt({ key: 'k', ctrlKey: true }))).toBe(true);
    expect(editorKeymapAllowedInHub(evt({ key: '/', metaKey: true }))).toBe(true);
    expect(editorKeymapAllowedInHub(evt({ key: '/', ctrlKey: true }))).toBe(true);
    expect(editorKeymapAllowedInHub(evt({ key: '/', metaKey: true, shiftKey: true }))).toBe(false);
    expect(editorKeymapAllowedInHub(evt({ key: '/', metaKey: true, altKey: true }))).toBe(false);
    expect(editorKeymapAllowedInHub(evt({ key: '/' }))).toBe(false);
    expect(editorKeymapAllowedInHub(evt({ key: ',', metaKey: true }))).toBe(true);
    expect(editorKeymapAllowedInHub(evt({ key: ',', ctrlKey: true }))).toBe(true);
    expect(editorKeymapAllowedInHub(evt({ key: ',', metaKey: true, shiftKey: true }))).toBe(false);
    expect(editorKeymapAllowedInHub(evt({ key: ',', metaKey: true, altKey: true }))).toBe(false);
    expect(editorKeymapAllowedInHub(evt({ key: 'n', metaKey: true }))).toBe(true);
    expect(editorKeymapAllowedInHub(evt({ key: 'o', metaKey: true }))).toBe(true);
    expect(editorKeymapAllowedInHub(evt({ key: 'o', ctrlKey: true }))).toBe(true);
    expect(editorKeymapAllowedInHub(evt({ key: 'o', metaKey: true, shiftKey: true }))).toBe(false);
    expect(editorKeymapAllowedInHub(evt({ key: 'o', metaKey: true, altKey: true }))).toBe(false);
    expect(editorKeymapAllowedInHub(evt({ key: 'p', metaKey: true, shiftKey: true }))).toBe(true);
    expect(editorKeymapAllowedInHub(evt({ key: '?' }))).toBe(true);
    expect(editorKeymapAllowedInHub(evt({ key: 'F1' }))).toBe(true);
  });

  it('never lets Undo or Redo pressed on a project page reach the photo open behind it', () => {
    for (const command of [{ metaKey: true }, { ctrlKey: true }]) {
      expect(editorKeymapAllowedInHub(evt({ key: 'z', ...command }), true)).toBe(false);
      expect(editorKeymapAllowedInHub(evt({ key: 'z', shiftKey: true, ...command }), true)).toBe(false);
    }
    expect(editorKeymapAllowedInHub(evt({ key: 'y', ctrlKey: true }), true)).toBe(false);
  });

  it('allows Save only for a project photo still open behind the hub', () => {
    expect(editorKeymapAllowedInHub(evt({ key: 's', metaKey: true }), true)).toBe(true);
    expect(editorKeymapAllowedInHub(evt({ key: 's', ctrlKey: true }), true)).toBe(true);
    expect(editorKeymapAllowedInHub(evt({ key: 's', metaKey: true }), false)).toBe(false);
    expect(editorKeymapAllowedInHub(evt({ key: 's', metaKey: true, shiftKey: true }), true)).toBe(false);
    expect(editorKeymapAllowedInHub(evt({ key: 's', metaKey: true, altKey: true }), true)).toBe(false);
  });

  it('blocks editor mutations that would fire behind the hub', () => {
    // Zen toggle, color swap/reset, tool picks, and layer-opacity digits.
    expect(editorKeymapAllowedInHub(evt({ key: 'f' }))).toBe(false);
    expect(editorKeymapAllowedInHub(evt({ key: 'x' }))).toBe(false);
    expect(editorKeymapAllowedInHub(evt({ key: 'd' }))).toBe(false);
    expect(editorKeymapAllowedInHub(evt({ key: 'v' }))).toBe(false);
    expect(editorKeymapAllowedInHub(evt({ key: '5' }))).toBe(false);
    // Shift+Q (quick mask) flips paint routing for the unmounted editor, so the
    // chord must stay dead while the Project Hub is open.
    expect(editorKeymapAllowedInHub(evt({ key: 'Q', shiftKey: true }))).toBe(false);
  });

  it('keeps New Layer (Cmd+Shift+N) gated out — it needs a live document', () => {
    expect(editorKeymapAllowedInHub(evt({ key: 'n', metaKey: true, shiftKey: true }))).toBe(false);
  });

  it('requires the command modifier for the palette and hub toggle', () => {
    expect(editorKeymapAllowedInHub(evt({ key: 'k' }))).toBe(false);
    expect(editorKeymapAllowedInHub(evt({ key: 'p', shiftKey: true }))).toBe(false);
  });
});

describe('shortcut search helpers', () => {
  it('returns a defensive copy when the search is blank', () => {
    const filtered = filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, '   ');

    expect(filtered).toEqual(KEYBOARD_SHORTCUT_SECTIONS);
    expect(filtered).not.toBe(KEYBOARD_SHORTCUT_SECTIONS);
    expect(filtered[0]?.rows).not.toBe(KEYBOARD_SHORTCUT_SECTIONS[0]?.rows);
  });

  it('filters by action label, shortcut, and section title', () => {
    expect(filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, 'duplicate').flatMap((section) => section.rows)).toEqual([
      { action: 'Duplicate a layer where you drop it', shortcut: 'Alt+drag layer' },
      { action: 'New layer via copy (duplicates the layer when nothing is selected)', shortcut: SHORTCUTS.duplicateLayer },
    ]);

    expect(filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, 'cmd+j').flatMap((section) => section.rows)).toEqual([
      { action: 'New layer via copy (duplicates the layer when nothing is selected)', shortcut: SHORTCUTS.duplicateLayer },
    ]);

    // Ask's own Brush toggle is found alongside the paint brush.
    expect(filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, 'brush').map((section) => section.title)).toEqual([
      'Ask',
      'Tools',
      'Brush and Color',
    ]);

    expect(filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, 'pixel grid').flatMap((section) => section.rows)).toEqual([
      { action: 'Show or hide pixel grid', shortcut: SHORTCUTS.showPixelGrid },
    ]);

    expect(filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, 'guides').flatMap((section) => section.rows)).toEqual([
      { action: 'Show or hide guides', shortcut: SHORTCUTS.showGuides },
      { action: 'Snap to guides', shortcut: 'Shift+Cmd+;' },
    ]);

    expect(filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, 'before and after').flatMap((section) => section.rows)).toEqual([
      { action: 'Compare Before and After', shortcut: SHORTCUTS.compareEffects },
    ]);

    expect(filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, 'hold to see before').flatMap((section) => section.rows)).toEqual([
      { action: 'Hold to see Before', shortcut: 'H' },
      { action: 'Hold to see Before; with a mask targeted, show its overlay', shortcut: SHORTCUTS.peekBeforeEffects },
      { action: 'Hold to see Before for the selected adjustment only', shortcut: SHORTCUTS.peekBeforeSelectedEffect },
    ]);

    expect(filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, 'handoff').flatMap((section) => section.rows)).toEqual([
      { action: 'Copy full editor report', shortcut: SHORTCUTS.copyEditorHandoffPack },
    ]);
  });

  it('matches Ctrl and Cmd for the same primary chord while preserving the rest of the combination', () => {
    const actions = (query: string) => filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, query)
      .flatMap((section) => section.rows.map((row) => row.action));

    for (const query of ['Ctrl+Z', 'Cmd+Z', 'Control+z', '⌃Z', '⌘Z']) {
      expect(actions(query), query).toEqual(['Undo last mark', 'Undo']);
    }
    expect(actions('Ctrl+Shift+Z')).toEqual(['Redo']);
    expect(actions('Shift+Cmd+Z')).toEqual(['Redo']);
    expect(actions("Shift+Ctrl+'")).toEqual(['Quick Export']);
    expect(actions('Alt+Shift+Ctrl+E')).toEqual(['Stamp the visible layers into a new one']);
    expect(actions('Ctrl+Backspace')).toEqual(['Fill selection or layer with background color']);
    expect(actions('Ctrl+Home')).toEqual(['Jump to first or last result']);
    expect(actions('Ctrl+Enter')).toEqual(['Send the request', 'Select the outline of a shape']);
    expect(actions('Ctrl+Shift+Alt+click')).toEqual([
      'Mask to selection (replace / add / subtract / intersect)',
      'Layer alpha to selection (replace / add / subtract / intersect)',
    ]);
    expect(actions('Ctrl+Y')).toEqual(['Redo alternate']);
    expect(actions('Cmd+Y')).toEqual([]);
    expect(actions('Cmd+V')).toEqual(['Paste or place photo']);
    expect(actions('Ctrl+V')).toEqual([]);
  });

  it('counts visible shortcut rows', () => {
    const tools = filterShortcutSections(KEYBOARD_SHORTCUT_SECTIONS, 'Tools');

    expect(countShortcutRows(tools)).toBe(TOOL_IDS.length);
    expect(countShortcutRows([])).toBe(0);
  });

  it('returns an actionable empty state only for active searches', () => {
    expect(shortcutSearchEmptyState('   ')).toBeNull();
    expect(shortcutSearchEmptyState('vanish')).toEqual({
      actionLabel: 'Clear Search',
      body: 'No shortcuts match “vanish”.',
      title: 'No matching shortcuts',
    });
  });

  it('trims the search query in the empty-state copy', () => {
    expect(shortcutSearchEmptyState('  no-match  ')?.body).toBe(
      'No shortcuts match “no-match”.',
    );
  });
});

// Two platform-pinned cases for `currentPlatformLabel`, the only place the
// published Cmd/Ctrl labels are decided. Node 21+ ships a *global* `navigator`
// (platform 'Win32' on a Windows host, 'Linux x86_64' on the CI runner), so a
// bare `typeof navigator === 'undefined'` check silently stopped identifying
// non-browser hosts and flipped every asserted `Cmd+…` chord to `Ctrl+…`.
// These pin both legs so a future refactor cannot reintroduce that coupling.
describe('currentPlatformLabel', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('stays deterministic on a node-like host even when a global navigator reports Win32', () => {
    // Exactly the Node >= 21 shape: `navigator` exists, `window` does not.
    vi.stubGlobal('navigator', { platform: 'Win32', userAgent: 'Node.js' });

    expect(typeof window).toBe('undefined');
    expect(currentPlatformLabel()).toBe('MacIntel');
    expect(shortcutPlatform()).toBe('mac');
    expect(shortcutDisplayLabel('Shift+Cmd+E')).toBe('Shift+Cmd+E');
  });

  it('reads the real navigator on a browser-like host', () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('navigator', { platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0)' });

    expect(currentPlatformLabel()).toBe('Win32');
    expect(shortcutPlatform()).toBe('other');
    expect(shortcutDisplayLabel('Shift+Cmd+E')).toBe('Shift+Ctrl+E');

    vi.stubGlobal('navigator', { platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh)' });

    expect(currentPlatformLabel()).toBe('MacIntel');
    expect(shortcutPlatform()).toBe('mac');
    expect(shortcutDisplayLabel('Shift+Cmd+E')).toBe('Shift+Cmd+E');
  });

  it('falls back to the user agent when a browser reports an empty platform', () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('navigator', { platform: '', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)' });

    expect(currentPlatformLabel()).toBe('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)');
    expect(shortcutPlatform()).toBe('mac');
  });
});

describe('shortcut accessibility helpers', () => {
  it('uses platform-correct primary-modifier labels', () => {
    expect(shortcutPlatform('MacIntel')).toBe('mac');
    expect(shortcutPlatform('iPhone')).toBe('mac');
    expect(shortcutPlatform('Win32')).toBe('other');
    expect(shortcutPlatform('Linux x86_64')).toBe('other');
    expect(shortcutDisplayLabel('Shift+Cmd+E', 'MacIntel')).toBe('Shift+Cmd+E');
    expect(shortcutDisplayLabel('Shift+Cmd+E', 'Win32')).toBe('Shift+Ctrl+E');
  });

  it('leaves single-key tool shortcuts ready for aria-keyshortcuts', () => {
    expect(ariaKeyShortcut(TOOL_SHORTCUTS.brush)).toBe('B');
    expect(ariaKeyShortcut(TOOL_SHORTCUTS.hand)).toBe('H');
  });

  it('publishes both accepted primary-modifier chords for aria-keyshortcuts', () => {
    expect(ariaKeyShortcut(TOOL_SHORTCUTS.transform)).toBe('Meta+T Control+T');
    expect(ariaKeyShortcut(SHORTCUTS.commandPalette)).toBe('Meta+K Control+K');
    expect(ariaKeyShortcut(SHORTCUTS.redoAlt)).toBe('Control+Y');
  });

  it('preserves shifted tool shortcuts while normalizing command chords', () => {
    expect(ariaKeyShortcut(TOOL_SHORTCUTS.bucket)).toBe('Shift+G');
    expect(ariaKeyShortcut(SHORTCUTS.export)).toBe('Shift+Meta+E Shift+Control+E');
    expect(ariaKeyShortcut(SHORTCUTS.quickExport)).toBe("Shift+Meta+' Shift+Control+'");
    expect(ariaKeyShortcut(SHORTCUTS.copyEditorHandoffPack)).toBe('Shift+Meta+H Shift+Control+H');
    expect(ariaKeyShortcut(SHORTCUTS.peekBeforeEffects)).toBe('\\');
  });
});

describe('isEditableTarget', () => {
  const g = globalThis as DomGlobals;
  const saved: DomGlobals = {};

  beforeAll(() => {
    saved.Element = g.Element;
    saved.HTMLElement = g.HTMLElement;
    saved.HTMLInputElement = g.HTMLInputElement;
    saved.HTMLTextAreaElement = g.HTMLTextAreaElement;
    saved.HTMLSelectElement = g.HTMLSelectElement;

    g.Element = StubHTMLElement;
    g.HTMLElement = StubHTMLElement;
    g.HTMLInputElement = StubHTMLInputElement;
    g.HTMLTextAreaElement = StubHTMLTextAreaElement;
    g.HTMLSelectElement = StubHTMLSelectElement;
  });

  afterAll(() => {
    g.Element = saved.Element;
    g.HTMLElement = saved.HTMLElement;
    g.HTMLInputElement = saved.HTMLInputElement;
    g.HTMLTextAreaElement = saved.HTMLTextAreaElement;
    g.HTMLSelectElement = saved.HTMLSelectElement;
  });

  it('treats an <input> as editable', () => {
    expect(isEditableTarget(new StubHTMLInputElement() as unknown as EventTarget)).toBe(true);
  });

  it('treats a <textarea> as editable', () => {
    expect(isEditableTarget(new StubHTMLTextAreaElement() as unknown as EventTarget)).toBe(true);
  });

  it('treats a <select> as editable', () => {
    expect(isEditableTarget(new StubHTMLSelectElement() as unknown as EventTarget)).toBe(true);
  });

  it('treats a contentEditable element as editable', () => {
    const el = new StubHTMLElement();
    el.isContentEditable = true;
    expect(isEditableTarget(el as unknown as EventTarget)).toBe(true);
  });

  it('treats a plain (non-editable) element as NOT editable', () => {
    const el = new StubHTMLElement();
    el.isContentEditable = false;
    expect(isEditableTarget(el as unknown as EventTarget)).toBe(false);
  });

  it('keeps keys in the notice seat from becoming canvas shortcuts', () => {
    const noticeButton = new StubHTMLElement();
    noticeButton.closestResolver = (selector) => selector.includes('[data-editor-notice-seat]') ? noticeButton : null;
    const target = noticeButton as unknown as EventTarget;
    expect(isEditableTarget(target)).toBe(true);
    expect(isTextEntryTarget(target)).toBe(false);
  });

  it('treats dialogs, menus, and navigation rows as global shortcut boundaries', () => {
    const el = new StubHTMLElement();
    el.closestResult = el;

    expect(isEditableTarget(el as unknown as EventTarget)).toBe(true);
    expect(el.closestSelector).toContain('[role="dialog"]');
    expect(el.closestSelector).toContain('[role="menuitem"]');
    expect(el.closestSelector).toContain('[role="treegrid"]');
    expect(el.closestSelector).toContain('[role="row"]');
    expect(isLocalShortcutBoundary(el as unknown as EventTarget)).toBe(true);
  });

  it('yields Jobs Cmd+Z and planner input events to the explicit automation boundary', () => {
    const jobsButton = new StubHTMLElement();
    jobsButton.closestResolver = (selector) => (
      selector.includes('data-automation-workspace-host') ? jobsButton : null
    );
    const plannerInput = new StubHTMLElement();
    plannerInput.closestResolver = jobsButton.closestResolver;
    const editorCanvas = new StubHTMLElement();

    expect(isAutomationWorkspaceTarget(plannerInput as unknown as EventTarget)).toBe(true);
    expect(shouldIgnoreGlobalEditorKeymapEvent({
      key: 'z',
      metaKey: true,
      target: jobsButton as unknown as EventTarget,
    } as KeyboardEvent)).toBe(true);
    expect(shouldIgnoreGlobalEditorKeymapEvent({
      key: 'z',
      metaKey: true,
      target: editorCanvas as unknown as EventTarget,
    } as KeyboardEvent)).toBe(false);
  });

  it('allows ? and F1 from a non-text control in Ask while blocking inputs and inner overlays', () => {
    const askHost = new StubHTMLElement();
    askHost.setAttribute('data-ask-document-shortcuts', 'true');
    const askButton = new StubHTMLElement();
    askButton.closestResolver = (selector) => (
      selector.includes('data-automation-workspace-host') ? askHost : null
    );

    expect(shouldIgnoreGlobalEditorKeymapEvent({
      key: '?',
      shiftKey: true,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      target: askButton as unknown as EventTarget,
    } as KeyboardEvent)).toBe(false);
    expect(shouldIgnoreGlobalEditorKeymapEvent({
      key: 'F1',
      shiftKey: false,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      target: askButton as unknown as EventTarget,
    } as KeyboardEvent)).toBe(false);
    expect(shouldIgnoreGlobalEditorKeymapEvent({
      key: '?',
      shiftKey: true,
      metaKey: false,
      ctrlKey: false,
      altKey: true,
      target: askButton as unknown as EventTarget,
    } as KeyboardEvent)).toBe(true);

    const askTextarea = new StubHTMLTextAreaElement();
    askTextarea.closestResolver = askButton.closestResolver;
    expect(shouldIgnoreGlobalEditorKeymapEvent({
      key: '?',
      shiftKey: true,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      target: askTextarea as unknown as EventTarget,
    } as KeyboardEvent)).toBe(true);

    for (const boundary of ['[role="dialog"]', '[role="menu"]', '[role="listbox"]', '[role="combobox"]', '[role="textbox"]']) {
      const inner = new StubHTMLElement();
      inner.closestResolver = (selector) => {
        if (selector.includes('data-automation-workspace-host')) return askHost;
        if (selector.includes(boundary)) return inner;
        return null;
      };
      expect(shouldIgnoreGlobalEditorKeymapEvent({
        key: '?',
        shiftKey: true,
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        target: inner as unknown as EventTarget,
      } as KeyboardEvent), boundary).toBe(true);
    }

    // Even when `data-ask-document-shortcuts` is omitted (draft showing, engine task, set review, draft bar),
    // unmodified ? and F1 still open Keyboard Shortcuts while document chords stay blocked.
    const plainHost = new StubHTMLElement();
    const askDraftControl = new StubHTMLElement();
    askDraftControl.closestResolver = (selector) => (
      selector.includes('data-automation-workspace-host') ? plainHost : null
    );
    expect(shouldIgnoreGlobalEditorKeymapEvent({
      key: '?',
      shiftKey: true,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      target: askDraftControl as unknown as EventTarget,
    } as KeyboardEvent)).toBe(false);
    expect(shouldIgnoreGlobalEditorKeymapEvent({
      key: 'F1',
      shiftKey: false,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      target: askDraftControl as unknown as EventTarget,
    } as KeyboardEvent)).toBe(false);
    expect(shouldIgnoreGlobalEditorKeymapEvent({
      key: 'z',
      shiftKey: false,
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      target: askDraftControl as unknown as EventTarget,
    } as KeyboardEvent)).toBe(true);

    // Creative Studio still blocks ? and F1.
    const studioButton = new StubHTMLElement();
    studioButton.closestResolver = (selector) => (
      selector.includes('data-creative-studio-root') ? studioButton : null
    );
    expect(shouldIgnoreGlobalEditorKeymapEvent({
      key: '?',
      shiftKey: true,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      target: studioButton as unknown as EventTarget,
    } as KeyboardEvent)).toBe(true);

    // An Ask draft bar or column with `data-ask-redo-shortcut` routes Redo (Shift+Cmd+Z / Ctrl+Y)
    // through the global keymap—including from a range slider—while keeping Undo blocked and honoring
    // every keymap guard (IME keyCode 229, tab busy, isolation).
    const beforeDoc = useEditorStore.getState().document;
    const beforeHub = useEditorStore.getState().hubOpen;
    useEditorStore.setState({ document: createBlankDocument(8, 8, 'Ask redo'), hubOpen: false });
    try {
      const redoHost = new StubHTMLElement();
      redoHost.setAttribute('data-ask-redo-shortcut', 'true');
      const draftBarButton = new StubHTMLElement();
      draftBarButton.closestResolver = (selector) => (
        selector.includes('data-automation-workspace-host') ? redoHost : null
      );
      const draftSlider = new StubHTMLInputElement();
      draftSlider.type = 'range';
      draftSlider.closestResolver = draftBarButton.closestResolver;

      expect(shouldIgnoreGlobalEditorKeymapEvent({
        key: 'z',
        shiftKey: true,
        metaKey: true,
        ctrlKey: false,
        altKey: false,
        target: draftBarButton as unknown as EventTarget,
      } as KeyboardEvent)).toBe(false);
      expect(shouldIgnoreGlobalEditorKeymapEvent({
        key: 'y',
        shiftKey: false,
        metaKey: false,
        ctrlKey: true,
        altKey: false,
        target: draftSlider as unknown as EventTarget,
      } as KeyboardEvent)).toBe(false);
      // Undo stays blocked while a draft stands open (no data-ask-document-shortcuts).
      expect(shouldIgnoreGlobalEditorKeymapEvent({
        key: 'z',
        shiftKey: false,
        metaKey: true,
        ctrlKey: false,
        altKey: false,
        target: draftBarButton as unknown as EventTarget,
      } as KeyboardEvent)).toBe(true);
      // What waits on the photo for Undo lets it through: it goes, and no older step.
      const release = registerCanvasDraftUndo({ read: () => null, stepBack: () => undefined }, 'ask-draft');
      noteCanvasDraft({ kind: 'ask-draft', label: 'Ask Draft', mark: 'a' }, 'ask-draft');
      expect(shouldIgnoreGlobalEditorKeymapEvent({
        key: 'z', shiftKey: false, metaKey: true, ctrlKey: false, altKey: false, target: draftBarButton as unknown as EventTarget,
      } as KeyboardEvent)).toBe(false);
      noteCanvasDraft(null, 'ask-draft');
      release();
      // IME composition (keyCode 229) and document isolation still block Redo.
      expect(shouldIgnoreGlobalEditorKeymapEvent({
        key: 'z',
        shiftKey: true,
        metaKey: true,
        ctrlKey: false,
        altKey: false,
        keyCode: 229,
        target: draftBarButton as unknown as EventTarget,
      } as KeyboardEvent)).toBe(true);
      useEditorStore.setState({ automationDocumentIsolationActive: true });
      expect(shouldIgnoreGlobalEditorKeymapEvent({
        key: 'z',
        shiftKey: true,
        metaKey: true,
        ctrlKey: false,
        altKey: false,
        target: draftBarButton as unknown as EventTarget,
      } as KeyboardEvent)).toBe(true);
      useEditorStore.setState({ automationDocumentIsolationActive: false });
    } finally {
      useEditorStore.setState({ document: beforeDoc, hubOpen: beforeHub });
    }
  });

  it('returns false for null', () => {
    expect(isEditableTarget(null)).toBe(false);
    expect(isLocalShortcutBoundary(null)).toBe(false);
  });

  it('returns false for an object that merely looks like an input (no prototype link)', () => {
    // The function checks instanceof, not duck-typed tagName, so a bare object is ignored.
    const fake = { tagName: 'INPUT', isContentEditable: false };
    expect(isEditableTarget(fake as unknown as EventTarget)).toBe(false);
  });

  it('returns false for an editable-looking plain object (isContentEditable without HTMLElement)', () => {
    const fake = { isContentEditable: true };
    expect(isEditableTarget(fake as unknown as EventTarget)).toBe(false);
  });

  it('does not depend on tagName casing or value — only on the prototype chain', () => {
    const weird = new StubHTMLInputElement();
    weird.tagName = 'input'; // lowercase / arbitrary
    expect(isEditableTarget(weird as unknown as EventTarget)).toBe(true);
  });

  it('does not claim Cmd/Ctrl+K from editable targets', () => {
    const input = new StubHTMLInputElement();
    const plain = new StubHTMLElement();

    expect(isCommandPaletteShortcut({
      ctrlKey: false,
      key: 'k',
      metaKey: true,
      target: input as unknown as EventTarget,
    })).toBe(false);
    expect(isCommandPaletteShortcut({
      ctrlKey: true,
      key: 'K',
      metaKey: false,
      target: plain as unknown as EventTarget,
    })).toBe(true);
    expect(isCommandPaletteShortcut({
      ctrlKey: true,
      key: 'j',
      metaKey: false,
      target: plain as unknown as EventTarget,
    })).toBe(false);
  });
});

/**
 * Clicking a layer row focuses a `role="row"` div, which `isEditableTarget`
 * reports as a shortcut boundary — and that disarmed Cmd+Z, Cmd+K and Cmd+S
 * until the user clicked the canvas again. The Layers treegrid is the only
 * surface in `src` carrying these roles, and it has no undo, save or palette
 * branch of its own, so a command chord there has no local meaning to protect.
 * Only the grid boundary moves: `isEditableTarget` itself is unchanged, which
 * the first case asserts outright.
 */
describe('isGridNavigationBoundary', () => {
  const g = globalThis as DomGlobals;
  const saved: DomGlobals = {};

  beforeAll(() => {
    saved.Element = g.Element;
    saved.HTMLElement = g.HTMLElement;
    saved.HTMLInputElement = g.HTMLInputElement;
    saved.HTMLTextAreaElement = g.HTMLTextAreaElement;
    saved.HTMLSelectElement = g.HTMLSelectElement;

    g.Element = StubHTMLElement;
    g.HTMLElement = StubHTMLElement;
    g.HTMLInputElement = StubHTMLInputElement;
    g.HTMLTextAreaElement = StubHTMLTextAreaElement;
    g.HTMLSelectElement = StubHTMLSelectElement;
  });

  afterAll(() => {
    g.Element = saved.Element;
    g.HTMLElement = saved.HTMLElement;
    g.HTMLInputElement = saved.HTMLInputElement;
    g.HTMLTextAreaElement = saved.HTMLTextAreaElement;
    g.HTMLSelectElement = saved.HTMLSelectElement;
  });

  const inRow = (element: StubHTMLElement) => (selector: string) => (
    selector.includes('[role="row"]') ? element : null
  );

  it('claims a layer row without moving isEditableTarget', () => {
    const row = new StubHTMLElement();
    row.closestResolver = inRow(row);

    expect(isGridNavigationBoundary(row as unknown as EventTarget)).toBe(true);
    // The boundary predicate the rest of the shell reads is untouched.
    expect(isEditableTarget(row as unknown as EventTarget)).toBe(true);
  });

  it('refuses a row nested inside a dialog, where Cmd+Z would undo behind the overlay', () => {
    const row = new StubHTMLElement();
    row.closestResolver = (selector) => (
      selector.includes('[role="row"]') || selector.includes('[role="dialog"]') ? row : null
    );

    expect(isGridNavigationBoundary(row as unknown as EventTarget)).toBe(false);
  });

  it('refuses a text field inside a row', () => {
    const field = new StubHTMLInputElement();
    field.closestResolver = inRow(field);

    expect(isGridNavigationBoundary(field as unknown as EventTarget)).toBe(false);
  });

  it('refuses a plain element and a null target', () => {
    expect(isGridNavigationBoundary(new StubHTMLElement() as unknown as EventTarget)).toBe(false);
    expect(isGridNavigationBoundary(null)).toBe(false);
  });

  it('lets Cmd+K through from a row but never from a dialog or a text field', () => {
    const row = new StubHTMLElement();
    row.closestResolver = inRow(row);
    const dialog = new StubHTMLElement();
    dialog.closestResolver = (selector) => (selector.includes('[role="dialog"]') ? dialog : null);
    const field = new StubHTMLInputElement();

    expect(isCommandPaletteShortcut({
      ctrlKey: false,
      key: 'k',
      metaKey: true,
      target: row as unknown as EventTarget,
    })).toBe(true);
    expect(isCommandPaletteShortcut({
      ctrlKey: false,
      key: 'k',
      metaKey: true,
      target: dialog as unknown as EventTarget,
    })).toBe(false);
    expect(isCommandPaletteShortcut({
      ctrlKey: false,
      key: 'k',
      metaKey: true,
      target: field as unknown as EventTarget,
    })).toBe(false);
  });
});

/**
 * The `[` and `]` keys and the Size slider used to disagree about the brush's
 * range: the keyboard clamped to 1-512 while the single Size control was built
 * 1-256. Holding `]` — which every basic-paint and effect-brush hint advertises
 * — walked the store to 512 in 10 px steps, and the readout's own arrow keys
 * then clamped to the slider's max, so one ArrowDown at 512 dropped straight to
 * 256 and silently halved the brush.
 *
 * The handler lives inside `useGlobalKeymap`, which only MenuBar mounts, so the
 * clamp and the step are exercised directly here — together they are the whole
 * keyboard brush-size path.
 */
describe('brush size keys', () => {
  it('shares its range with the Size slider rather than keeping a second one', () => {
    expect(clampBrushSize(BRUSH_SIZE_MAX + 1)).toBe(BRUSH_SIZE_MAX);
    expect(clampBrushSize(512, 'heal')).toBe(192);
    expect(clampBrushSize(512, 'heal', true)).toBe(384);
    expect(clampBrushSize(BRUSH_SIZE_MIN - 1)).toBe(BRUSH_SIZE_MIN);
    expect(toolSliderMeta('brush-size').defaultValue).toBeGreaterThanOrEqual(BRUSH_SIZE_MIN);
    expect(toolSliderMeta('brush-size').defaultValue).toBeLessThanOrEqual(BRUSH_SIZE_MAX);
  });

  it('never walks ] past a value the slider itself would reject', () => {
    let size = BRUSH_SIZE_MIN;

    for (let press = 0; press < 200; press += 1) {
      size = clampBrushSize(size + brushSizeStep(size));
      expect(size).toBeLessThanOrEqual(BRUSH_SIZE_MAX);
      expect(size).toBeGreaterThanOrEqual(BRUSH_SIZE_MIN);
    }

    expect(size).toBe(BRUSH_SIZE_MAX);
  });

  it('never walks [ below the slider’s own minimum', () => {
    let size = BRUSH_SIZE_MAX;

    for (let press = 0; press < 200; press += 1) {
      size = clampBrushSize(size - brushSizeStep(size));
      expect(size).toBeGreaterThanOrEqual(BRUSH_SIZE_MIN);
    }

    expect(size).toBe(BRUSH_SIZE_MIN);
  });
});

/**
 * `Shift+[` and `Shift+]` shipped in the cheat sheet, in docs/manual/painting.md
 * and in docs/manual/shortcuts-and-command-palette.md, and never once fired: the
 * handler asked for `event.key === '['`, and on every standard layout holding
 * Shift over that physical key produces `'{'`. The chord fell through to the tool
 * lookup and did nothing at all. The resolver now reads the physical key first,
 * which is the same code-not-key idiom this file already uses for `Quote` and
 * `Backslash`.
 */
describe('brushKeyAdjustment', () => {
  it('reads Shift+[ as hardness down even though the layout emits “{”', () => {
    expect(brushKeyAdjustment({ code: 'BracketLeft', key: '{', shiftKey: true }))
      .toEqual({ direction: -1, kind: 'hardness' });
  });

  it('reads Shift+] as hardness up even though the layout emits “}”', () => {
    expect(brushKeyAdjustment({ code: 'BracketRight', key: '}', shiftKey: true }))
      .toEqual({ direction: 1, kind: 'hardness' });
  });

  it('keeps the unshifted brackets on the brush-size path', () => {
    expect(brushKeyAdjustment({ code: 'BracketLeft', key: '[', shiftKey: false }))
      .toEqual({ direction: -1, kind: 'size' });
    expect(brushKeyAdjustment({ code: 'BracketRight', key: ']', shiftKey: false }))
      .toEqual({ direction: 1, kind: 'size' });
  });

  it('still reads hardness from a layout that emits the bare bracket with Shift held', () => {
    expect(brushKeyAdjustment({ code: 'BracketLeft', key: '[', shiftKey: true }))
      .toEqual({ direction: -1, kind: 'hardness' });
  });

  it('keeps the character route for a layout that puts “[” on another physical key', () => {
    expect(brushKeyAdjustment({ code: 'Digit5', key: '[', shiftKey: false }))
      .toEqual({ direction: -1, kind: 'size' });
  });

  it('returns null for a key that is not a bracket', () => {
    expect(brushKeyAdjustment({ code: 'KeyB', key: 'b', shiftKey: false })).toBeNull();
    expect(brushKeyAdjustment({ code: 'Semicolon', key: ';', shiftKey: true })).toBeNull();
  });

  it('resolves an adjustment for every published bracket binding', () => {
    const published = [
      [SHORTCUTS.brushSizeDown, '[', { direction: -1, kind: 'size' }],
      [SHORTCUTS.brushSizeUp, ']', { direction: 1, kind: 'size' }],
      [SHORTCUTS.brushHardnessDown, 'Shift+[', { direction: -1, kind: 'hardness' }],
      [SHORTCUTS.brushHardnessUp, 'Shift+]', { direction: 1, kind: 'hardness' }],
    ] as const;
    const codes: Record<string, string> = { '[': 'BracketLeft', ']': 'BracketRight' };
    const shifted: Record<string, string> = { '[': '{', ']': '}' };

    for (const [binding, chord, expected] of published) {
      expect(binding).toBe(chord);
      const shiftKey = binding.startsWith('Shift+');
      const bracket = binding.slice(-1);
      // The event a standard layout produces when the person presses the published chord.
      const event = { code: codes[bracket] ?? '', key: shiftKey ? shifted[bracket] ?? '' : bracket, shiftKey };
      expect(brushKeyAdjustment(event), binding).toEqual(expected);
    }
  });
});

// Heal keeps its own hardness, so Shift+[ / Shift+] must move only the active tool's value.
describe('brushHardnessKeyPatch', () => {
  it('changes only the Heal hardness while Heal is active', () => {
    const patch = brushHardnessKeyPatch('heal', { brushHardness: 80, healAutomatic: false, healHardness: 50 }, 1);
    expect(patch).toEqual({ healHardness: 55 });
    expect(patch).not.toHaveProperty('brushHardness');
  });

  it('steps from the Heal value the slider shows and stays inside the Heal range', () => {
    expect(brushHardnessKeyPatch('heal', { brushHardness: 80, healAutomatic: true, healHardness: 10 }, 1)).toEqual({ healHardness: 85 });
    expect(brushHardnessKeyPatch('heal', { brushHardness: 80, healAutomatic: true, healHardness: 80 }, -1)).toEqual({ healHardness: 80 });
    expect(brushHardnessKeyPatch('heal', { brushHardness: 80, healAutomatic: false, healHardness: 95 }, 1)).toEqual({ healHardness: 95 });
  });

  it('changes only the Brush hardness for every other tool', () => {
    for (const tool of ['brush', 'eraser', 'smudge', 'clone'] as const) {
      expect(brushHardnessKeyPatch(tool, { brushHardness: 80, healAutomatic: true, healHardness: 20 }, -1), tool).toEqual({ brushHardness: 75 });
    }
    expect(brushHardnessKeyPatch('brush', { brushHardness: 98, healAutomatic: true, healHardness: 20 }, 1)).toEqual({ brushHardness: 100 });
  });
});

/**
 * `[` / `]` used to write `brushSize` whatever tool was in hand: on Liquify the
 * ring and the Size slider stayed frozen while Brush's size moved behind the
 * person's back, and on Move or Text the keys did the same. Shift+[ / Shift+]
 * likewise moved `brushHardness` on tools that show no hardness at all.
 */
describe('brushKeyPatch', () => {
  const options = {
    brushHardness: 80,
    brushSize: 24,
    brushTipId: null,
    eraserTipId: null,
    healAutomatic: false,
    healHardness: 50,
    liquifySize: 120,
    quickSelectSize: 60,
  } as const;
  const size = (direction: 1 | -1) => ({ direction, kind: 'size' as const });
  const hardness = (direction: 1 | -1) => ({ direction, kind: 'hardness' as const });

  it('resizes the Liquify brush, not the Brush size, while Liquify is in hand', () => {
    expect(brushKeyPatch('liquify', options, size(1))).toEqual({ liquifySize: 130 });
    expect(brushKeyPatch('liquify', options, size(-1))).toEqual({ liquifySize: 110 });
    expect(brushKeyPatch('quickSelect', options, size(1))).toEqual({ quickSelectSize: 65 });
  });

  it('clamps Liquify at its own slider range', () => {
    expect(brushKeyPatch('liquify', { ...options, liquifySize: LIQUIFY_SIZE_MIN }, size(-1))).toEqual({ liquifySize: LIQUIFY_SIZE_MIN });
    expect(brushKeyPatch('liquify', { ...options, liquifySize: LIQUIFY_SIZE_MAX }, size(1))).toEqual({ liquifySize: LIQUIFY_SIZE_MAX });
  });

  it('keeps the Brush and Heal size paths', () => {
    expect(brushKeyPatch('brush', options, size(1))).toEqual({ brushSize: 26 });
    expect(brushKeyPatch('smudge', { ...options, brushSize: 100 }, size(-1))).toEqual({ brushSize: 95 });
    expect(brushKeyPatch('heal', { ...options, brushSize: 512 }, size(1))).toEqual({ brushSize: 192 });
  });

  it('does nothing on a tool that shows no brush ring', () => {
    for (const tool of TOOL_IDS) {
      const patch = brushKeyPatch(tool, options, size(1));
      expect(patch === null, tool).toBe(!toolHasFamily(tool, 'brush-cursor'));
      expect(brushKeyPatch(tool, options, hardness(1)) === null || toolHasFamily(tool, 'brush-cursor'), tool).toBe(true);
    }
  });

  it('hardness keys do nothing where no hardness slider is shown', () => {
    expect(brushKeyPatch('liquify', options, hardness(-1))).toBeNull();
    expect(brushKeyPatch('pencil', options, hardness(-1))).toBeNull();
    expect(brushKeyPatch('brush', { ...options, brushTipId: 'tip-1' }, hardness(-1))).toBeNull();
    expect(brushKeyPatch('eraser', { ...options, eraserTipId: 'tip-1' }, hardness(-1))).toBeNull();
  });

  it('hardness keys still move the hardness of the tool in hand', () => {
    expect(brushKeyPatch('brush', options, hardness(-1))).toEqual({ brushHardness: 75 });
    expect(brushKeyPatch('eraser', options, hardness(1))).toEqual({ brushHardness: 85 });
    expect(brushKeyPatch('heal', options, hardness(1))).toEqual({ healHardness: 55 });
  });
});

describe('applyOpacityKey', () => {
  const makeDoc = (activeLayerId = 'layer-1') => ({
    id: 'doc-1',
    activeLayerId,
    layers: [
      { id: 'layer-1', name: 'Layer 1', type: 'raster', opacity: 1, visible: true, blendMode: 'normal', effects: [], offset: { x: 0, y: 0 }, sourceSize: { w: 10, h: 10 }, locked: false, hasMask: false },
      { id: 'layer-2', name: 'Layer 2', type: 'raster', opacity: 1, visible: true, blendMode: 'normal', effects: [], offset: { x: 0, y: 0 }, sourceSize: { w: 10, h: 10 }, locked: false, hasMask: false },
    ],
  }) as unknown as Parameters<typeof adjacentLayerId>[0];

  it('sets active paint tool brushOpacity when a paint-dab tool other than smudge is active', () => {
    const setLayerOpacity = vi.fn();
    const updateToolOptions = vi.fn();

    expect(applyOpacityKey({ activeTool: 'brush', document: makeDoc(), setLayerOpacity, updateToolOptions }, 4)).toBe(true);
    expect(updateToolOptions).toHaveBeenCalledWith({ brushOpacity: 40 });
    expect(setLayerOpacity).not.toHaveBeenCalled();

    expect(applyOpacityKey({ activeTool: 'eraser', document: makeDoc(), setLayerOpacity, updateToolOptions }, 0)).toBe(true);
    expect(updateToolOptions).toHaveBeenCalledWith({ brushOpacity: 100 });
  });

  it('sets fillOpacity when bucket or gradient is active', () => {
    const setLayerOpacity = vi.fn();
    const updateToolOptions = vi.fn();

    expect(applyOpacityKey({ activeTool: 'gradient', document: makeDoc(), setLayerOpacity, updateToolOptions }, 7)).toBe(true);
    expect(updateToolOptions).toHaveBeenCalledWith({ fillOpacity: 70 });
    expect(setLayerOpacity).not.toHaveBeenCalled();
  });

  it('sets active layer opacity when a non-paint tool or smudge is active', () => {
    const setLayerOpacity = vi.fn();
    const updateToolOptions = vi.fn();

    expect(applyOpacityKey({ activeTool: 'move', document: makeDoc('layer-2'), setLayerOpacity, updateToolOptions }, 3)).toBe(true);
    expect(setLayerOpacity).toHaveBeenCalledWith('layer-2', 0.3);
    expect(updateToolOptions).not.toHaveBeenCalled();

    expect(applyOpacityKey({ activeTool: 'smudge', document: makeDoc('layer-1'), setLayerOpacity, updateToolOptions }, 0)).toBe(true);
    expect(setLayerOpacity).toHaveBeenCalledWith('layer-1', 1);
  });
});

describe('applyFlowKey', () => {
  const press = (activeTool: ToolId, digit: number) => {
    const updateToolOptions = vi.fn();
    return { handled: applyFlowKey({ activeTool, updateToolOptions }, digit), calls: updateToolOptions.mock.calls };
  };

  it.each(['brush', 'pencil', 'eraser', 'clone', 'dodgeBurn', 'sponge'] as const)('sets the Flow of %s', (tool) => {
    expect(press(tool, 3)).toEqual({ handled: true, calls: [[{ brushFlow: 30 }]] });
    expect(press(tool, 0)).toEqual({ handled: true, calls: [[{ brushFlow: 100 }]] });
  });

  it.each(['smudge', 'heal', 'bucket', 'gradient', 'move', 'marquee'] as const)('leaves %s, which has no Flow, alone', (tool) => {
    expect(press(tool, 5)).toEqual({ handled: false, calls: [] });
  });
});

describe('two-digit layer opacity keys', () => {
  const press = (chord: { current: OpacityDigitChord | null; repeat?: boolean; nowMs?: number }, digit: number, nowMs: number, repeat = false) => {
    chord.nowMs = nowMs;
    chord.repeat = repeat;
    return applyOpacityKey(useEditorStore.getState(), digit, () => true, chord);
  };
  const setUp = () => {
    const document = createBlankDocument(8, 8, 'Opacity digits');
    useEditorStore.getState().setDocument(document, { dirty: false });
    useEditorStore.getState().setActiveTool('move');
    return { layerId: document.layers[0]!.id, chord: { current: null as OpacityDigitChord | null } };
  };
  const opacity = () => useEditorStore.getState().document!.layers[0]!.opacity;
  const rows = () => useEditorStore.getState().history.undoStack.length;

  it('3 then 5 typed quickly is 35% in one History entry that undoes to the opacity before', () => {
    const { chord } = setUp();
    press(chord, 3, 1000);
    expect(opacity()).toBeCloseTo(0.3);
    press(chord, 5, 1200);
    expect(opacity()).toBeCloseTo(0.35);
    expect(rows()).toBe(1);
    useEditorStore.getState().undo();
    expect(opacity()).toBe(1);
  });

  it('0 then 0 is 0%, and 0 then 5 is 5%', () => {
    const { chord } = setUp();
    press(chord, 0, 1000);
    press(chord, 0, 1100);
    expect(opacity()).toBe(0);
    expect(rows()).toBe(1);
    press(chord, 0, 5000);
    press(chord, 5, 5100);
    expect(opacity()).toBeCloseTo(0.05);
    expect(rows()).toBe(2);
  });

  it('a single digit still gives its tens value, and a slow second digit starts over', () => {
    const { chord } = setUp();
    press(chord, 4, 1000);
    expect(opacity()).toBeCloseTo(0.4);
    press(chord, 5, 1000 + OPACITY_DIGIT_CHORD_MS + 1);
    expect(opacity()).toBeCloseTo(0.5);
    expect(rows()).toBe(2);
  });

  it('a held key does not combine with itself, and a third digit starts a new chord', () => {
    const { chord } = setUp();
    press(chord, 4, 1000);
    press(chord, 4, 1030, true);
    expect(opacity()).toBeCloseTo(0.4);
    press(chord, 5, 1100);
    expect(opacity()).toBeCloseTo(0.45);
    press(chord, 7, 1200);
    expect(opacity()).toBeCloseTo(0.7);
    expect(rows()).toBe(2);
  });

  it('brush tools keep the single-digit mapping and no chord starts', () => {
    const { chord } = setUp();
    useEditorStore.getState().setActiveTool('brush');
    press(chord, 3, 1000);
    press(chord, 5, 1100);
    expect(useEditorStore.getState().toolOptions.brushOpacity).toBe(50);
    expect(opacity()).toBe(1);
    expect(rows()).toBe(0);
  });
});

describe('blend mode keys', () => {
  const event = (key: string, code: string, mods: Partial<Record<'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey', boolean>> = {}) => ({
    key, code, altKey: false, ctrlKey: false, metaKey: false, shiftKey: true, ...mods,
  });

  it('reads Shift+Plus and Shift+Minus by character or physical key, and nothing else', () => {
    expect(blendModeKeyDirection(event('+', 'Equal'))).toBe(1);
    expect(blendModeKeyDirection(event('_', 'Minus'))).toBe(-1);
    expect(blendModeKeyDirection(event('+', 'NumpadAdd'))).toBe(1);
    expect(blendModeKeyDirection(event('=', 'Equal', { shiftKey: false }))).toBeNull();
    expect(blendModeKeyDirection(event('-', 'Minus', { shiftKey: false }))).toBeNull();
    expect(blendModeKeyDirection(event('+', 'Equal', { metaKey: true }))).toBeNull();
    expect(blendModeKeyDirection(event('+', 'Equal', { ctrlKey: true }))).toBeNull();
    expect(blendModeKeyDirection(event('+', 'Equal', { altKey: true }))).toBeNull();
  });

  const storeWith = (type: string, blendMode = 'normal') => {
    const setLayerBlendMode = vi.fn();
    const document = {
      id: 'doc-1',
      activeLayerId: 'layer-1',
      layers: [{ id: 'layer-1', name: 'Layer 1', type, opacity: 1, visible: true, blendMode, effects: [], offset: { x: 0, y: 0 }, sourceSize: { w: 10, h: 10 }, locked: false, hasMask: false }],
    } as unknown as Parameters<typeof cycleBlendModeKey>[0]['document'];
    return { document, selectedLayerIds: ['layer-1'], setLayerBlendMode };
  };

  it('steps a raster layer forward from Normal and wraps backward to the last mode, never Pass Through', () => {
    const forward = storeWith('raster');
    expect(cycleBlendModeKey(forward, 1)).toBe(true);
    expect(forward.setLayerBlendMode).toHaveBeenCalledWith('layer-1', 'dissolve');
    const back = storeWith('raster');
    expect(cycleBlendModeKey(back, -1)).toBe(true);
    const last = back.setLayerBlendMode.mock.calls[0]![1];
    expect(last).not.toBe('normal');
    expect(last).not.toBe('pass-through');
    const around = storeWith('raster', last);
    cycleBlendModeKey(around, 1);
    expect(around.setLayerBlendMode).toHaveBeenCalledWith('layer-1', 'normal');
  });

  it('includes Pass Through for a group and refuses an adjustment layer', () => {
    const seen = new Set<string>();
    let mode = 'normal';
    for (let step = 0; step < 200; step += 1) {
      const group = storeWith('group', mode);
      cycleBlendModeKey(group, 1);
      mode = group.setLayerBlendMode.mock.calls[0]![1];
      seen.add(mode);
    }
    expect(seen.has('pass-through')).toBe(true);
    const adjustment = storeWith('adjustment');
    expect(cycleBlendModeKey(adjustment, 1)).toBe(false);
    expect(adjustment.setLayerBlendMode).not.toHaveBeenCalled();
  });

  it('leaves Pass Through out when a group is active but a raster layer is selected with it', () => {
    const setLayerBlendMode = vi.fn();
    const layer = (id: string, type: string, blendMode: string) => ({ id, name: id, type, opacity: 1, visible: true, blendMode, effects: [], offset: { x: 0, y: 0 }, sourceSize: { w: 10, h: 10 }, locked: false, hasMask: false });
    const document = { id: 'doc-1', activeLayerId: 'group-1', layers: [layer('layer-1', 'raster', 'normal'), layer('group-1', 'group', 'pass-through')] } as unknown as Parameters<typeof cycleBlendModeKey>[0]['document'];
    let mode = 'normal';
    for (let step = 0; step < 200; step += 1) {
      const doc = { ...document!, layers: document!.layers.map((entry) => (entry.id === 'group-1' ? { ...entry, blendMode: mode } : entry)) } as typeof document;
      setLayerBlendMode.mockClear();
      expect(cycleBlendModeKey({ document: doc, selectedLayerIds: ['layer-1', 'group-1'], setLayerBlendMode }, 1)).toBe(true);
      mode = setLayerBlendMode.mock.calls[0]![1];
      expect(mode).not.toBe('pass-through');
    }
  });

  it('is one History entry per step on a real layer', () => {
    const document = createBlankDocument(8, 8, 'Blend keys');
    useEditorStore.getState().setDocument(document, { dirty: false });
    expect(cycleBlendModeKey(useEditorStore.getState(), 1)).toBe(true);
    expect(cycleBlendModeKey(useEditorStore.getState(), 1)).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(2);
    expect(useEditorStore.getState().document!.layers[0]!.blendMode).not.toBe('normal');
    useEditorStore.getState().undo();
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers[0]!.blendMode).toBe('normal');
  });

  it('is listed in the shortcuts help', () => {
    const rows = KEYBOARD_SHORTCUT_SECTIONS.flatMap((section) => section.rows);
    expect(rows.some((row) => row.shortcut === 'Shift++ / Shift+-' && /blend mode/i.test(row.action))).toBe(true);
  });
});

describe('adjacentLayerId', () => {
  const doc = {
    id: 'doc-1',
    activeLayerId: 'layer-2',
    layers: [
      { id: 'layer-1' },
      { id: 'layer-2' },
      { id: 'layer-3' },
    ],
  } as unknown as Parameters<typeof adjacentLayerId>[0];

  it('returns the layer below (-1) or above (+1) in stack order', () => {
    expect(adjacentLayerId(doc, -1)).toBe('layer-1');
    expect(adjacentLayerId(doc, 1)).toBe('layer-3');
    expect(adjacentLayerId({ ...doc, activeLayerId: 'layer-1' }, -1)).toBeNull();
    expect(adjacentLayerId({ ...doc, activeLayerId: 'layer-3' }, 1)).toBeNull();
  });
});

describe('shortcut sheet rows spell arrows one way', () => {
  it('uses "Arrow keys", "↑ / ↓" and "← / →" and keeps Shift+drag with the pointer rows', () => {
    const allRows = KEYBOARD_SHORTCUT_SECTIONS.flatMap((section) => section.rows.map((row) => ({ ...row, section: section.title })));
    expect(allRows.some((row) => row.shortcut === '↑ ↓' || row.shortcut === 'Left / Right Arrow')).toBe(false);
    expect(allRows.find((row) => row.section === 'Document Tabs')?.shortcut).toBe('← / →');
    expect(allRows.find((row) => row.action === 'Move through search results')?.shortcut).toBe('↑ / ↓');
    expect(allRows.find((row) => row.action === 'Constrain move to axis')?.section).toBe('Canvas and Pointer');
    expect(allRows.filter((row) => row.section === 'General' && row.action.startsWith('Keyboard shortcuts')).map((row) => row.action)).toEqual(['Keyboard shortcuts', 'Keyboard shortcuts (alternate)']);
  });
});

describe('F10 menu bar navigation and panel keys from Hub and Ask', () => {
  it('allows unmodified F10 in Hub while keeping Shift+F10 local', () => {
    expect(editorKeymapAllowedInHub({ key: 'F10', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBe(true);
    expect(editorKeymapAllowedInHub({ key: 'F10', metaKey: false, ctrlKey: false, shiftKey: true, altKey: false })).toBe(false);
  });
});

describe('numeric field arrow stepping and zoom Shift steps', () => {
  it('computes consistent plain, Shift, and Alt deltas while ignoring IME and Ctrl/Meta', () => {
    const base = { key: 'ArrowUp', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
    expect(arrowStepDelta(base, 1)).toBe(1);
    expect(arrowStepDelta({ ...base, shiftKey: true }, 1)).toBe(10);
    expect(arrowStepDelta({ ...base, altKey: true }, 1)).toBe(0.1);
    expect(arrowStepDelta({ ...base, key: 'ArrowDown', shiftKey: true }, 0.5)).toBe(-5);
    expect(arrowStepDelta({ ...base, ctrlKey: true }, 1)).toBeNull();
    expect(arrowStepDelta({ ...base, nativeEvent: { isComposing: true } }, 1)).toBeNull();
    expect(arrowStepDelta({ ...base, keyCode: 229 }, 1)).toBeNull();
    expect(arrowStepDelta(base, 1, true)).toBeNull();
    expect(stepNumericValue(0.1, 0.2, { min: 0, max: 1 })).toBe(0.3);
  });

  it('steps export byte limits without losing comma-formatted input or 3-decimal precision', () => {
    expect(stepExportByteLimitDraft({ value: '1,500', unit: 'kB', composing: false }, 1).value).toBe('1501');
    expect(stepExportByteLimitDraft({ value: '1,500', unit: 'kB', composing: false }, 1, { shift: true }).value).toBe('1510');
    expect(stepExportByteLimitDraft({ value: '1,5', unit: 'MB', composing: false }, 1).value).toBe('1.6');
    expect(stepExportByteLimitDraft({ value: '123.456', unit: 'kB', composing: false }, 1).value).toBe('124.456');
    expect(stepExportByteLimitDraft({ value: '500', unit: 'kB', composing: false }, 1, { alt: true }).value).toBe('500.1');
    expect(stepExportByteLimitDraft({ value: '1', unit: 'kB', composing: false }, -1).value).toBe('1');
    expect(stepExportByteLimitDraft({ value: '1,500', unit: 'kB', composing: true }, 1).value).toBe('1,500');
  });

  it('keeps ShapeSelectionDialog arrow steps within parseShapeDraft bounds', () => {
    const draft = { shape: 'rectangle' as const, mode: 'replace' as const, x: '90', y: '80', w: '10', h: '20', feather: '250' };
    const steppedFeather = stepShapeSelectionField(draft, draft, 'feather', 10, 100, 100);
    expect(steppedFeather.feather).toBe(String(SHAPE_FEATHER_MAX));
    expect(parseShapeDraft(steppedFeather, 100, 100)).not.toBeNull();

    const steppedX = stepShapeSelectionField(draft, draft, 'x', 10, 100, 100);
    expect(steppedX.x).toBe('90');
    expect(parseShapeDraft(steppedX, 100, 100)).not.toBeNull();

    const steppedW = stepShapeSelectionField(draft, draft, 'w', 10, 100, 100);
    expect(steppedW.w).toBe('10');
    expect(parseShapeDraft(steppedW, 100, 100)).not.toBeNull();
  });

  it('makes two-stop Shift zoom strictly larger than a single Arrow stop across the range', () => {
    for (const percent of [39, 100, 400]) {
      const oneUp = nextZoomPercent(percent / 100, 'in');
      const twoUp = nextZoomPercent(oneUp / 100, 'in');
      expect(twoUp - percent).toBeGreaterThan(oneUp - percent);
      const oneDown = nextZoomPercent(percent / 100, 'out');
      const twoDown = nextZoomPercent(oneDown / 100, 'out');
      expect(percent - twoDown).toBeGreaterThan(percent - oneDown);
    }
  });
});
