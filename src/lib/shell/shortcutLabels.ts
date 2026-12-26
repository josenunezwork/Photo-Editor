import type { ToolId } from '@/model/EditorValueTypes';
import { TOOL_IDS, toolShortcutDisplay } from '@/model/toolRegistry';

// The shortcut strings the editor publishes: platform spelling, the `SHORTCUTS` record and the
// per-tool record. `keymap.ts` re-exports these; dispatch for them lives there.

export type ShortcutPlatform = 'mac' | 'other';

/**
 * The platform string the shortcut labels are derived from.
 *
 * Non-browser hosts (Vitest's `node` environment, `vite-node` scripts, generated
 * artifacts) must resolve deterministically, or every published `Cmd+…` label
 * would silently depend on the machine that ran the build. `navigator` alone can
 * no longer answer "is this a browser?": Node 21+ ships a **global `navigator`**
 * whose `platform` reports the host OS ('Win32' on Windows), so the old
 * `typeof navigator === 'undefined'` guard stopped firing outside browsers the
 * moment the toolchain moved past Node 20 — turning every asserted `Cmd` chord
 * into `Ctrl` on a Windows/Linux runner. A real browser always exposes `window`
 * too, so requiring **both** restores the intended "browser or bust" test on
 * every Node version.
 *
 * Exported for the platform-pinned tests; prefer `shortcutPlatform` /
 * `shortcutDisplayLabel` everywhere else.
 */
export function currentPlatformLabel(): string {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    // Keep non-browser consumers (tests, scripts, generated artifacts) deterministic.
    return 'MacIntel';
  }

  return navigator.platform || navigator.userAgent;
}

export function shortcutPlatform(platform = currentPlatformLabel()): ShortcutPlatform {
  return /mac|iphone|ipad|ipod/i.test(platform) ? 'mac' : 'other';
}

/**
 * The modifier key's name as the keyboard prints it: Option on a Mac, Alt
 * elsewhere. "Alt-click" names a key a Mac keyboard does not label. Lives here,
 * beside the platform test, so editor-core copy (layer rows) can spell it
 * without importing the tool-hint chunk.
 */
export function altKeyName(platform = currentPlatformLabel()): string {
  return shortcutPlatform(platform) === 'mac' ? 'Option' : 'Alt';
}

export function shortcutDisplayLabel(shortcut: string, platform = currentPlatformLabel()): string {
  const primaryModifier = shortcutPlatform(platform) === 'mac' ? 'Cmd' : 'Ctrl';
  return shortcut.replace(/\bCmd\b/g, primaryModifier);
}

const displayShortcut = (shortcut: string) => shortcutDisplayLabel(shortcut);

export const SHORTCUTS = {
  commandPalette: displayShortcut('Cmd+K'),
  ask: displayShortcut('Cmd+/'),
  preferences: displayShortcut('Cmd+,'),
  keyboardShortcuts: '?',
  newDocument: displayShortcut('Cmd+N'),
  open: displayShortcut('Cmd+O'),
  save: displayShortcut('Cmd+S'),
  export: displayShortcut('Shift+Cmd+E'),
  quickExport: displayShortcut("Shift+Cmd+'"),
  print: displayShortcut('Cmd+P'),
  copyEditorHandoffPack: displayShortcut('Shift+Cmd+H'),
  cut: displayShortcut('Cmd+X'),
  copy: displayShortcut('Cmd+C'),
  copyAdjustments: displayShortcut('Shift+Cmd+C'),
  pasteAdjustments: displayShortcut('Shift+Cmd+V'),
  undo: displayShortcut('Cmd+Z'),
  redo: displayShortcut('Shift+Cmd+Z'),
  redoAlt: 'Ctrl+Y',
  selectAll: displayShortcut('Cmd+A'),
  selectNone: displayShortcut('Cmd+D'),
  reselect: displayShortcut('Shift+Cmd+D'),
  selectInvert: displayShortcut('Shift+Cmd+I'),
  // GIMP's own Quick Mask binding. Not a Cmd chord, so no displayShortcut.
  quickMask: 'Shift+Q',
  newLayer: displayShortcut('Shift+Cmd+N'),
  duplicateLayer: displayShortcut('Cmd+J'),
  layerViaCut: displayShortcut('Shift+Cmd+J'),
  groupLayer: displayShortcut('Cmd+G'),
  ungroupLayer: displayShortcut('Shift+Cmd+G'),
  moveLayerDown: displayShortcut('Cmd+['),
  moveLayerUp: displayShortcut('Cmd+]'),
  moveLayerToBottom: displayShortcut('Shift+Cmd+['),
  moveLayerToTop: displayShortcut('Shift+Cmd+]'),
  selectLayerBelow: 'Alt+[',
  selectLayerAbove: 'Alt+]',
  toggleClippingMask: displayShortcut('Cmd+Alt+G'),
  mergeDown: displayShortcut('Cmd+E'),
  imageSize: displayShortcut('Cmd+Alt+I'),
  canvasSize: displayShortcut('Cmd+Alt+C'),
  levels: displayShortcut('Cmd+L'),
  curves: displayShortcut('Cmd+M'),
  hueSaturation: displayShortcut('Cmd+U'),
  colorBalance: displayShortcut('Cmd+B'),
  invertColors: displayShortcut('Cmd+I'),
  desaturate: displayShortcut('Shift+Cmd+U'),
  repeatLastFilter: displayShortcut('Cmd+F'),
  clearSelection: 'Delete',
  // One chord each: screen readers read this string as "shortcut …", and two alternatives
  // read as a riddle. The Delete key still fills too; Backspace is the key every keyboard has
  // (the Mac key labelled "delete" sends it).
  fillForeground: 'Alt+Backspace',
  fillBackground: displayShortcut('Cmd+Backspace'),
  fill: 'Shift+Backspace',
  opacity: '1–9, 0',
  fit: displayShortcut('Cmd+0'),
  actualSize: displayShortcut('Cmd+1'),
  zoomIn: displayShortcut('Cmd++'),
  zoomOut: displayShortcut('Cmd+-'),
  showRulers: displayShortcut('Cmd+R'),
  showGuides: displayShortcut('Cmd+;'),
  showPixelGrid: displayShortcut("Cmd+'"),
  // Control on a Mac too: macOS hides the browser on Cmd+H before the page hears it.
  selectionEdges: 'Ctrl+H',
  compareEffects: 'Y',
  peekBeforeEffects: '\\',
  peekBeforeSelectedEffect: 'Shift+\\',
  brushSizeDown: '[',
  brushSizeUp: ']',
  brushHardnessDown: 'Shift+[',
  brushHardnessUp: 'Shift+]',
  brushFlow: 'Shift+0–9',
  // Control on a Mac too: Cmd is not part of it.
  brushAdjustDrag: 'Ctrl+Alt+drag',
  swapColors: 'X',
  defaultColors: 'D',
  twoUp: 'Shift+Y',
  zenMode: 'F',
  // Cmd+Shift+H (the natural "Hub" mnemonic) is already claimed by
  // `copyEditorHandoffPack`, so the Project Hub leave-editor chord uses
  // Cmd+Shift+P ("Project") instead.
  projectHub: displayShortcut('Cmd+Shift+P'),
} as const;

/**
 * Display strings for every tool shortcut, derived from the registry rather than restated.
 * `toolShortcutDisplay` returns bare keys already formatted and chords raw, so only the chord
 * arm needs this module's platform formatting.
 */
export const TOOL_SHORTCUTS: Record<ToolId, string> = Object.fromEntries(
  TOOL_IDS.map((id) => {
    const shortcut = toolShortcutDisplay(id);

    return [id, shortcut === null ? '' : shortcut.kind === 'chord' ? displayShortcut(shortcut.chord) : shortcut.display];
  }),
) as Record<ToolId, string>;

const MAC_GLYPHS: Readonly<Record<string, string>> = { Ctrl: '⌃', Alt: '⌥', Option: '⌥', Shift: '⇧', Cmd: '⌘' };
const MAC_GLYPH_ORDER = ['Ctrl', 'Alt', 'Shift', 'Cmd'];
/** The Windows and Linux order: Ctrl+Alt+Shift+Key. */
const OTHER_MODIFIER_ORDER = ['Ctrl', 'Alt', 'Shift'];
const PLAIN_KEY = /^(.|\d–\d|F\d{1,2}|Enter|Esc|Home|End|Tab|Space|Backspace|Delete|Arrows)$/;

/** Splits `Cmd+Shift+Z` into modifiers and key; `Cmd++` keeps `+` as the key. */
function splitChord(chord: string): { mods: string[]; key: string } {
  if (chord.endsWith('++')) return { mods: chord.slice(0, -2).split('+'), key: '+' };
  const parts = chord.split('+');
  return { mods: parts.slice(0, -1), key: parts[parts.length - 1] ?? '' };
}

/** One real key (including `/` itself), or alternatives of one such as `Home/End`. */
const isPlainKey = (key: string) => PLAIN_KEY.test(key) || key.split('/').every((part) => PLAIN_KEY.test(part));

/**
 * A chord spelled for the viewer: Mac glyphs in Apple's order (⇧⌘E), or words in the Windows order elsewhere
 * (Ctrl+Alt+Shift+E). Only a modifier run ending in one real key is rewritten; gestures like "Alt+click mask" keep
 * their words. Render-only: the `SHORTCUTS` strings stay as they are for `aria-keyshortcuts`.
 */
export function shortcutGlyphLabel(shortcut: string, platform = currentPlatformLabel()): string {
  const spelled = shortcutDisplayLabel(shortcut, platform);
  const mac = shortcutPlatform(platform) === 'mac';
  return spelled.split(' / ').map((chord) => {
    const { mods, key } = splitChord(chord);
    if (mods.length === 0 || !isPlainKey(key) || !mods.every((mod) => mod in MAC_GLYPHS)) return chord;
    const order = mac ? MAC_GLYPH_ORDER : OTHER_MODIFIER_ORDER;
    const ordered = [...new Set(mods.map((mod) => (mod === 'Option' ? 'Alt' : mod)))]
      .sort((a, b) => order.indexOf(a) - order.indexOf(b));
    return mac ? ordered.map((mod) => MAC_GLYPHS[mod]).join('') + key : [...ordered, key].join('+');
  }).join(' / ');
}

const GESTURE_WORD = /^(click|drag|double-click)\b/i;

/**
 * A mouse-gesture row spelled for the viewer. On a Mac a modifier run followed by a gesture word becomes glyphs in
 * Apple's order plus a hyphen and the gesture ("Alt+click mask" -> "⌥-click mask", "Cmd+Shift+click" -> "⇧⌘-click"),
 * matching the "Option-click" the tool hints use. Elsewhere, and for anything that is not modifiers then a gesture,
 * the text is returned unchanged. Render-only.
 */
export function shortcutGestureLabel(shortcut: string, platform = currentPlatformLabel()): string {
  if (shortcutPlatform(platform) !== 'mac') return shortcut;
  return shortcut.split(' / ').map((chord) => {
    const parts = chord.split('+');
    const gesture = parts[parts.length - 1] ?? '';
    const mods = parts.slice(0, -1);
    if (mods.length === 0 || !GESTURE_WORD.test(gesture) || !mods.every((mod) => mod in MAC_GLYPHS)) return chord;
    const ordered = [...new Set(mods.map((mod) => (mod === 'Option' ? 'Alt' : mod)))]
      .sort((a, b) => MAC_GLYPH_ORDER.indexOf(a) - MAC_GLYPH_ORDER.indexOf(b));
    return `${ordered.map((mod) => MAC_GLYPHS[mod]).join('')}-${gesture}`;
  }).join(' / ');
}
