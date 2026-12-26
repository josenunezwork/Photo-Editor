/**
 * The single source of truth for every per-tool *fact* in the editor.
 *
 * Identity, copy, shortcut, toolbar placement and behavioural family membership all live here, so
 * that adding a tool is one edit. Spread across separate label records, shortcut tables and
 * `Set<ToolId>` literals they drift silently: a label record disagreeing with its twin publishes
 * two names for one tool, and a shortcut table entry no dispatch branch honours publishes a key
 * that does nothing.
 *
 * Behaviour (pointer handling, cursor branches, Tool Options controls) deliberately stays with the
 * interaction layer: that is real per-tool code, not duplication.
 *
 * This module is pure data. It must not import React, lucide, or anything from `@/lib`, `@/state`,
 * or `@/ui`: every one of those layers imports *this*, and `Toolbar.tsx` owns the id→icon map
 * precisely because icons are React components the model layer cannot hold.
 */

/**
 * Behavioural memberships that consumers previously each re-declared. They overlap but are **not**
 * interchangeable — `brush-cursor` is `paint-dab` plus Liquify and Quick Selection, and `basic-paint` is the three
 * plain pixel brushes without the effect brushes — so collapsing any pair would change behaviour.
 */
export type ToolFamily =
  /** Applies GIMP dab coverage; drives the paint status chip. */
  | 'paint-dab'
  /** Draws the on-canvas brush ring. `paint-dab` plus Liquify and Quick Selection, which have their own sizes. */
  | 'brush-cursor'
  /** The three plain pixel brushes, for hint copy that talks about painting pixels. */
  | 'basic-paint'
  /** Brushes that modulate existing pixels rather than laying down colour. */
  | 'effect-brush'
  /** Drag-to-define selection tools, for hint copy about selection modes. */
  | 'selection'
  /** Tools whose gesture is an on-canvas manipulation with a commit/cancel bar. */
  | 'direct-manipulation'
  /**
   * The tools quick mask pauses. A quick-mask stroke writes a grayscale selection mask, and only
   * the three `basic-paint` brushes can do that — every tool here either hard-requires a layer
   * target or refuses a mask, so the canvas refuses the gesture before any side effect and the
   * hint says why. Selection tools, move, crop, text, pen, shape, picker, zoom and hand are
   * untouched and are deliberately not members.
   */
  | 'quick-mask-paused'
  /**
   * The tools a Channels paint target actually restricts. The channel write mask exists on exactly
   * one shader — the paint-coverage pass, whose `uChannelWrite` uniform `Compositor` sets from the
   * current target — so a tool is restricted if and only if its pixels arrive through that pass.
   * `paint-dab` is NOT the same set: Clone and Healing Brush stamp dabs but hand their result to
   * the image-buffer path, and Bucket Fill paints no dab yet composites coverage.
   */
  | 'channel-restricted'
  /**
   * The raster tools a Channels paint target does **not** restrict: they write through a whole-
   * image or region image buffer, or warp one, and no channel write mask reaches those paths — so
   * they rewrite every colour channel they touch whatever the panel is targeting. Declared rather
   * than inferred from the complement, because "every tool that is not `channel-restricted`" would
   * also sweep in Move, Text and the selection tools, which write no raster pixels at all. The
   * Channels panel names both sides from these two families so the guarantee cannot be over-claimed.
   */
  | 'channel-unrestricted'
  /**
   * Tools whose stroke starts only on a layer's pixels and refuses a layer mask target: Clone, the effect
   * brushes, Healing Brush, History Brush and Liquify. Gradient, Bucket and the plain brushes paint a mask.
   * The canvas cursor and hint name the refusal from this family before the press makes it.
   */
  | 'layer-pixels-only'
  /**
   * The last tool of each Essentials rail group: in a window taller than 760 px the toolbar draws a
   * hairline after each member, so a tool that moves between groups moves its divider with it.
   */
  | 'essentials-group-end';

export type ToolShortcut =
  | {
      kind: 'key';
      /** Lowercase bare key. */
      key: string;
      /** Whether Shift must be held. */
      shift?: boolean;
      /**
       * When set, the key matches *only* at this exact shift state. Without it a shift-less binding
       * also fires with Shift held, which is what `toolForKey`'s `if (key === 'v') return 'move'`
       * has always done. For a letter whose Shift chord belongs to something else.
       */
      exactShift?: boolean;
      /** Re-pressing the key while this tool is already active cycles a tool option instead. */
      cyclesOption?: 'marqueeShape';
    }
  | {
      kind: 'chord';
      /** Raw chord; `keymap.displayShortcut` formats it per platform. */
      chord: string;
    };

/** What a tool is for, as the rail and the More list group it. Order only; behaviour reads `ToolFamily`. */
export type ToolRailFamily = 'arrange' | 'select' | 'crop' | 'paint' | 'fill' | 'retouch' | 'draw' | 'view';

export interface ToolDefinition {
  readonly id: string;
  /** Canonical display name: menus, command palette, tooltips, shortcut help. */
  readonly label: string;
  /** Compact paint status-chip label, when the canonical one is too long for the chip. */
  readonly paintChipLabel?: string;
  /** Shortcut-help row copy, which uses sentence case where the canonical label uses title case. */
  readonly shortcutHelpLabel?: string;
  readonly shortcut: ToolShortcut | null;
  readonly toolbarGroup: 'essentials' | 'more';
  /** Tools of one family stand together in `TOOL_DEFINITIONS`: the Pro rail parts them, the More list heads them. */
  readonly railFamily: ToolRailFamily;
  /** Shares the Pro rail slot of the tool declared before it; without it a tool has a slot of its own. */
  readonly sharesSlot?: true;
  readonly families: readonly ToolFamily[];
}

/** Declared in toolbar order; the toolbar, the shortcut-help Tools section, and `TOOL_IDS` all follow it. */
export const TOOL_DEFINITIONS = [
  {
    id: 'move',
    label: 'Move',
    shortcut: { kind: 'key', key: 'v' },
    toolbarGroup: 'essentials',
    railFamily: 'arrange',
    families: [],
  },
  {
    id: 'transform',
    label: 'Free Transform',
    shortcutHelpLabel: 'Free transform',
    shortcut: { kind: 'chord', chord: 'Cmd+T' },
    toolbarGroup: 'essentials',
    railFamily: 'arrange',
    sharesSlot: true,
    families: ['direct-manipulation', 'essentials-group-end'],
  },
  {
    id: 'marquee',
    label: 'Marquee',
    // Re-pressing M with Marquee active swaps rectangle/ellipse rather than re-selecting the tool.
    shortcut: { kind: 'key', key: 'm', cyclesOption: 'marqueeShape' },
    toolbarGroup: 'essentials',
    railFamily: 'select',
    families: ['selection'],
  },
  {
    id: 'lasso',
    label: 'Lasso',
    shortcut: { kind: 'key', key: 'l' },
    toolbarGroup: 'more',
    railFamily: 'select',
    families: ['selection'],
  },
  {
    id: 'magneticLasso',
    label: 'Magnetic Lasso',
    shortcutHelpLabel: 'Magnetic lasso',
    shortcut: { kind: 'key', key: 'w', shift: true },
    toolbarGroup: 'more',
    railFamily: 'select',
    sharesSlot: true,
    families: [],
  },
  {
    id: 'wand',
    label: 'Magic Wand',
    shortcutHelpLabel: 'Magic wand',
    shortcut: { kind: 'key', key: 'w' },
    toolbarGroup: 'more',
    railFamily: 'select',
    families: ['selection'],
  },
  {
    id: 'quickSelect',
    label: 'Quick Selection',
    shortcutHelpLabel: 'Quick selection',
    // Shift+Q is Quick Mask.
    shortcut: { kind: 'key', key: 'q', exactShift: true },
    toolbarGroup: 'more',
    railFamily: 'select',
    sharesSlot: true,
    families: ['selection', 'brush-cursor'],
  },
  {
    id: 'crop',
    label: 'Crop',
    shortcut: { kind: 'key', key: 'c' },
    toolbarGroup: 'essentials',
    railFamily: 'crop',
    families: ['direct-manipulation', 'essentials-group-end'],
  },
  {
    id: 'brush',
    label: 'Brush',
    shortcut: { kind: 'key', key: 'b' },
    toolbarGroup: 'essentials',
    railFamily: 'paint',
    families: ['paint-dab', 'brush-cursor', 'basic-paint', 'channel-restricted'],
  },
  {
    id: 'pencil',
    label: 'Pencil',
    shortcut: { kind: 'key', key: 'n' },
    toolbarGroup: 'more',
    railFamily: 'paint',
    sharesSlot: true,
    families: ['paint-dab', 'brush-cursor', 'basic-paint', 'channel-restricted'],
  },
  {
    id: 'eraser',
    label: 'Eraser',
    shortcut: { kind: 'key', key: 'e' },
    toolbarGroup: 'essentials',
    railFamily: 'paint',
    families: ['paint-dab', 'brush-cursor', 'basic-paint', 'channel-restricted'],
  },
  {
    id: 'bucket',
    label: 'Bucket Fill',
    shortcutHelpLabel: 'Bucket fill',
    shortcut: { kind: 'key', key: 'g', shift: true },
    toolbarGroup: 'essentials',
    railFamily: 'fill',
    families: ['quick-mask-paused', 'channel-restricted'],
  },
  {
    id: 'gradient',
    label: 'Gradient',
    shortcut: { kind: 'key', key: 'g' },
    toolbarGroup: 'essentials',
    railFamily: 'fill',
    sharesSlot: true,
    families: ['quick-mask-paused', 'channel-unrestricted', 'essentials-group-end'],
  },
  {
    id: 'clone',
    label: 'Clone',
    shortcutHelpLabel: 'Clone stamp',
    shortcut: { kind: 'key', key: 's' },
    toolbarGroup: 'more',
    railFamily: 'retouch',
    families: ['paint-dab', 'brush-cursor', 'quick-mask-paused', 'channel-unrestricted', 'layer-pixels-only'],
  },
  {
    id: 'heal',
    label: 'Healing Brush',
    paintChipLabel: 'Heal',
    shortcutHelpLabel: 'Healing brush',
    shortcut: { kind: 'key', key: 'j' },
    toolbarGroup: 'more',
    railFamily: 'retouch',
    sharesSlot: true,
    families: ['paint-dab', 'brush-cursor', 'quick-mask-paused', 'channel-unrestricted', 'layer-pixels-only'],
  },
  {
    id: 'historyBrush',
    label: 'History Brush',
    shortcutHelpLabel: 'History brush',
    // Photoshop's Y is Before and After here, as in Lightroom, with Shift+Y beside it.
    shortcut: { kind: 'key', key: 's', shift: true },
    toolbarGroup: 'more',
    railFamily: 'retouch',
    sharesSlot: true,
    families: ['paint-dab', 'brush-cursor', 'quick-mask-paused', 'channel-unrestricted', 'layer-pixels-only'],
  },
  {
    id: 'dodgeBurn',
    label: 'Dodge / Burn',
    shortcut: { kind: 'key', key: 'o' },
    toolbarGroup: 'more',
    railFamily: 'retouch',
    families: ['paint-dab', 'brush-cursor', 'effect-brush', 'quick-mask-paused', 'channel-restricted', 'layer-pixels-only'],
  },
  {
    id: 'sponge',
    label: 'Sponge',
    shortcut: { kind: 'key', key: 'o', shift: true },
    toolbarGroup: 'more',
    railFamily: 'retouch',
    sharesSlot: true,
    families: ['paint-dab', 'brush-cursor', 'effect-brush', 'quick-mask-paused', 'channel-restricted', 'layer-pixels-only'],
  },
  {
    id: 'blurSharpen',
    label: 'Blur / Sharpen',
    shortcut: { kind: 'key', key: 'u', shift: true },
    toolbarGroup: 'more',
    railFamily: 'retouch',
    // Dodge/Burn and Sponge modulate pixels inside the coverage pass and stay channel-restricted;
    // these two read the drawable into an image buffer and write it back, which the mask misses.
    families: ['paint-dab', 'brush-cursor', 'effect-brush', 'quick-mask-paused', 'channel-unrestricted', 'layer-pixels-only'],
  },
  {
    id: 'smudge',
    label: 'Smudge',
    shortcut: { kind: 'key', key: 'r' },
    toolbarGroup: 'more',
    railFamily: 'retouch',
    sharesSlot: true,
    families: ['paint-dab', 'brush-cursor', 'effect-brush', 'quick-mask-paused', 'channel-unrestricted', 'layer-pixels-only'],
  },
  {
    id: 'liquify',
    label: 'Liquify',
    shortcut: { kind: 'key', key: 'l', shift: true },
    toolbarGroup: 'more',
    railFamily: 'retouch',
    // Draws a brush ring but does not lay down dabs: its own size, no hardness falloff.
    families: ['brush-cursor', 'quick-mask-paused', 'channel-unrestricted', 'layer-pixels-only'],
  },
  {
    id: 'text',
    label: 'Text',
    shortcut: { kind: 'key', key: 't' },
    toolbarGroup: 'essentials',
    railFamily: 'draw',
    families: [],
  },
  {
    id: 'pen',
    label: 'Pen',
    // Cmd/Ctrl+Shift+P (Project Hub) is claimed by the command branch, so the bare and Shift
    // chords stay free for the vector pair.
    shortcut: { kind: 'key', key: 'p' },
    toolbarGroup: 'more',
    railFamily: 'draw',
    families: [],
  },
  {
    id: 'directSelect',
    label: 'Direct Selection',
    shortcutHelpLabel: 'Direct Selection (edit path anchors)',
    // Bare A is unclaimed — the `key === 'a'` branch in the keymap sits behind Cmd/Ctrl (Select All).
    shortcut: { kind: 'key', key: 'a' },
    toolbarGroup: 'more',
    railFamily: 'draw',
    sharesSlot: true,
    families: [],
  },
  {
    id: 'shape',
    label: 'Shape',
    shortcut: { kind: 'key', key: 'u' },
    toolbarGroup: 'more',
    railFamily: 'draw',
    families: [],
  },
  {
    id: 'picker',
    label: 'Color Picker',
    shortcutHelpLabel: 'Color picker',
    shortcut: { kind: 'key', key: 'i' },
    toolbarGroup: 'essentials',
    railFamily: 'view',
    families: ['essentials-group-end'],
  },
  {
    // No key of its own: I belongs to the Color Picker, and every free letter is a future tool's.
    id: 'measure',
    label: 'Measure',
    shortcut: null,
    toolbarGroup: 'more',
    railFamily: 'view',
    sharesSlot: true,
    families: [],
  },
  {
    id: 'zoom',
    label: 'Zoom',
    shortcut: { kind: 'key', key: 'z' },
    toolbarGroup: 'essentials',
    railFamily: 'view',
    families: [],
  },
  {
    id: 'hand',
    label: 'Hand',
    shortcut: { kind: 'key', key: 'h' },
    toolbarGroup: 'essentials',
    railFamily: 'view',
    families: [],
  },
] as const satisfies readonly ToolDefinition[];

export type ToolId = (typeof TOOL_DEFINITIONS)[number]['id'];

type MemberId<Tool, Family extends ToolFamily> = Tool extends { readonly id: infer Id; readonly families: readonly (infer Member)[] }
  ? Family extends Member ? Id : never
  : never;
/** The ids in one family, so a function that has dealt with a family can prove which tools are left. */
export type ToolIdInFamily<Family extends ToolFamily> = MemberId<(typeof TOOL_DEFINITIONS)[number], Family>;

/**
 * `TOOL_DEFINITIONS` is `as const` so `ToolId` can be derived from it, which makes its element type
 * a union of narrow literal shapes where an omitted optional field does not exist at all. Every
 * read of an optional field goes through this widened view instead.
 */
type RegisteredTool = ToolDefinition & { readonly id: ToolId };
const DEFINITIONS: readonly RegisteredTool[] = TOOL_DEFINITIONS;

/*
 * Every derived table is built in one pass over the definitions. Boot pays for this module the
 * moment the global keymap loads, so it materialises the tables once rather than running a helper
 * and an intermediate array per table.
 */
const ids: ToolId[] = [];
const byId = new Map<ToolId, ToolDefinition>();
const labels = {} as Record<ToolId, string>;
const essentials: ToolId[] = [];
const more: ToolId[] = [];
const families = new Map<ToolFamily, Set<ToolId>>();

for (const tool of DEFINITIONS) {
  ids.push(tool.id);
  byId.set(tool.id, tool);
  labels[tool.id] = tool.label;
  (tool.toolbarGroup === 'essentials' ? essentials : more).push(tool.id);

  for (const family of tool.families) {
    const members = families.get(family) ?? new Set<ToolId>();

    members.add(tool.id);
    families.set(family, members);
  }
}

/** The Pro rail's slots in order: each holds one tool, or the related tools that take turns in it. */
export function toolRailSlots(): readonly (readonly ToolId[])[] {
  const slots: ToolId[][] = [];

  for (const tool of DEFINITIONS) {
    if (tool.sharesSlot) slots[slots.length - 1].push(tool.id);
    else slots.push([tool.id]);
  }

  return slots;
}

/** Every tool id, in toolbar order. */
export const TOOL_IDS: readonly ToolId[] = ids;

/** Canonical display names: menus, command palette, tooltips, shortcut help. */
export const TOOL_LABELS: Record<ToolId, string> = labels;

export const ESSENTIAL_TOOL_IDS: readonly ToolId[] = essentials;
export const MORE_TOOL_IDS: readonly ToolId[] = more;

export function toolDefinition(id: ToolId): ToolDefinition {
  const tool = byId.get(id);

  if (!tool) {
    throw new Error(`Unknown tool id: ${id}`);
  }

  return tool;
}

/*
 * The two labels below have one consumer each, so they are accessors rather than materialised
 * tables: this module is boot-critical (the global keymap needs it at startup) and a record of every tool
 * costs boot bytes for every surface that never reads it.
 */

/** Shortcut-help row copy: the canonical label unless the help dialog uses different case. */
export function toolShortcutHelpLabel(id: ToolId): string {
  const tool = toolDefinition(id);

  return tool.shortcutHelpLabel ?? tool.label;
}

/**
 * Compact paint status-chip label, or null for a tool that paints no dabs. Membership comes from the
 * family, not from a field: all but Healing Brush use their canonical label unchanged, so only a
 * tool whose name does not fit the chip declares `paintChipLabel`.
 */
export function toolPaintChipLabel(id: ToolId): string | null {
  if (!toolHasFamily(id, 'paint-dab')) {
    return null;
  }

  const tool = toolDefinition(id);

  return tool.paintChipLabel ?? tool.label;
}

/** The tools in a behavioural family, in toolbar order. */
export function toolsInFamily(family: ToolFamily): readonly ToolId[] {
  const members = families.get(family);

  return members ? ids.filter((id) => members.has(id)) : [];
}

export function toolHasFamily<Family extends ToolFamily>(id: ToolId, family: Family): id is ToolIdInFamily<Family> {
  return families.get(family)?.has(id) ?? false;
}

/**
 * The display string the shortcut help and tooltips show. Chords come back raw for
 * `keymap.displayShortcut` to format per platform; bare keys are already platform-neutral.
 */
export function toolShortcutDisplay(id: ToolId): { kind: 'key'; display: string } | { kind: 'chord'; chord: string } | null {
  const { shortcut } = toolDefinition(id);

  if (!shortcut) {
    return null;
  }

  if (shortcut.kind === 'chord') {
    return { kind: 'chord', chord: shortcut.chord };
  }

  return { kind: 'key', display: (shortcut.shift ? 'Shift+' : '') + shortcut.key.toUpperCase() };
}

/**
 * Bare-key tool dispatch. Returns the tool a key selects, or null when the key selects none.
 *
 * A key with both a plain and a Shift binding matches exactly. A key with only a plain binding also
 * fires with Shift held — long-standing behaviour, since `if (key === 'v') return 'move'` never
 * examined the modifier — unless the tool declares `exactShift`.
 *
 * The stateful case (re-pressing M to cycle the marquee shape) is not decided here; callers read
 * `toolDefinition(id).shortcut.cyclesOption` and act on it, keeping this function pure.
 */
export function toolIdForKey(key: string, shiftKey: boolean): ToolId | null {
  const lower = key.toLowerCase();
  let looseMatch: ToolId | null = null;

  for (const tool of DEFINITIONS) {
    if (tool.shortcut?.kind !== 'key' || tool.shortcut.key !== lower) {
      continue;
    }

    if ((tool.shortcut.shift ?? false) === shiftKey) {
      return tool.id;
    }

    if (shiftKey && !tool.shortcut.shift && !tool.shortcut.exactShift) {
      looseMatch = tool.id;
    }
  }

  return looseMatch;
}
