import { describe, expect, it } from 'vitest';

import {
  ESSENTIAL_TOOL_IDS,
  MORE_TOOL_IDS,
  TOOL_DEFINITIONS,
  TOOL_IDS,
  TOOL_LABELS,
  toolPaintChipLabel,
  toolStatusLabel,
  toolDefinition,
  toolHasFamily,
  toolIdForKey,
  toolShortcutDisplay,
  toolsInFamily,
  type ToolFamily,
  type ToolId,
} from './toolRegistry';

/**
 * The registry's own invariants. Type exhaustiveness already forces a new tool to carry every
 * field; what it cannot see is whether the *values* still hold together — a stolen shortcut, a
 * tool that falls out of both toolbar groups, a paint chip label on a tool that paints no dabs.
 *
 * The family sets and the toolbar lists below are pinned verbatim rather than re-derived. That is
 * deliberate: re-deriving them from the same array they check would assert nothing, while a literal
 * pin turns any future membership change into a visible, reviewable diff.
 */

const TOOLBAR_ORDER: readonly ToolId[] = [
  'move',
  'transform',
  'marquee',
  'lasso',
  'magneticLasso',
  'wand',
  'crop',
  'brush',
  'pencil',
  'eraser',
  'bucket',
  'gradient',
  'clone',
  'heal',
  'dodgeBurn',
  'sponge',
  'blurSharpen',
  'smudge',
  'liquify',
  'text',
  'pen',
  'directSelect',
  'shape',
  'picker',
  'zoom',
  'hand',
];

/** Every family membership, in toolbar order — the order `toolsInFamily` returns. */
const FAMILY_PINS: ReadonlyArray<readonly [ToolFamily, readonly ToolId[]]> = [
  ['paint-dab', ['brush', 'pencil', 'eraser', 'clone', 'heal', 'dodgeBurn', 'sponge', 'blurSharpen', 'smudge']],
  ['brush-cursor', ['brush', 'pencil', 'eraser', 'clone', 'heal', 'dodgeBurn', 'sponge', 'blurSharpen', 'smudge', 'liquify']],
  ['basic-paint', ['brush', 'pencil', 'eraser']],
  ['effect-brush', ['dodgeBurn', 'sponge', 'blurSharpen', 'smudge']],
  ['selection', ['marquee', 'lasso', 'wand']],
  ['direct-manipulation', ['transform', 'crop']],
  ['quick-mask-paused', ['bucket', 'gradient', 'clone', 'heal', 'dodgeBurn', 'sponge', 'blurSharpen', 'smudge', 'liquify']],
  ['channel-restricted', ['brush', 'pencil', 'eraser', 'bucket', 'dodgeBurn', 'sponge']],
  ['channel-unrestricted', ['gradient', 'clone', 'heal', 'blurSharpen', 'smudge', 'liquify']],
];

function keyShortcut(id: ToolId): { key: string; shift: boolean; exactShift: boolean } | null {
  const { shortcut } = toolDefinition(id);

  if (shortcut?.kind !== 'key') {
    return null;
  }

  return { key: shortcut.key, shift: shortcut.shift ?? false, exactShift: shortcut.exactShift ?? false };
}

describe('tool registry identity and placement', () => {
  it('declares each id once, in toolbar order', () => {
    expect(TOOL_IDS).toEqual(TOOL_DEFINITIONS.map((tool) => tool.id));
    expect(TOOL_IDS).toEqual(TOOLBAR_ORDER);
    expect(new Set(TOOL_IDS).size).toBe(TOOL_IDS.length);
    expect(TOOL_IDS).toHaveLength(26);
  });

  it('splits the toolbar into two groups that partition every tool', () => {
    // A tool missing from both groups would vanish from the toolbar while still typechecking.
    expect([...ESSENTIAL_TOOL_IDS, ...MORE_TOOL_IDS].sort()).toEqual([...TOOL_IDS].sort());
    expect(ESSENTIAL_TOOL_IDS.filter((id) => MORE_TOOL_IDS.includes(id))).toEqual([]);
  });

  it('keeps the Essentials/More placement it shipped with', () => {
    expect(ESSENTIAL_TOOL_IDS).toEqual([
      'move',
      'transform',
      'marquee',
      'crop',
      'brush',
      'eraser',
      'bucket',
      'gradient',
      'text',
      'picker',
      'zoom',
      'hand',
    ]);
    expect(MORE_TOOL_IDS).toEqual([
      'lasso',
      'magneticLasso',
      'wand',
      'pencil',
      'clone',
      'heal',
      'dodgeBurn',
      'sponge',
      'blurSharpen',
      'smudge',
      'liquify',
      'pen',
      'directSelect',
      'shape',
    ]);
  });

  it('gives every tool a non-empty label', () => {
    expect(TOOL_IDS.filter((id) => TOOL_LABELS[id].trim() === '')).toEqual([]);
  });
});

describe('tool registry shortcuts', () => {
  it('never lets two tools claim the same key and shift state', () => {
    // The failure this catches: a new tool quietly shadowing an existing binding, which the
    // dispatch loop would resolve by declaration order rather than by anyone's decision.
    const claims = TOOL_IDS.flatMap((id) => {
      const shortcut = keyShortcut(id);

      return shortcut ? [`${shortcut.shift ? 'Shift+' : ''}${shortcut.key}`] : [];
    });

    expect(new Set(claims).size).toBe(claims.length);
  });

  it('dispatches every declared key shortcut back to its own tool', () => {
    // `directSelect` shipped an `A` row in the shortcut help for the whole life of the tool with no
    // dispatch branch behind it. A round-trip over every key shortcut is what makes that impossible.
    const unreachable = TOOL_IDS.filter((id) => {
      const shortcut = keyShortcut(id);

      return shortcut !== null && toolIdForKey(shortcut.key, shortcut.shift) !== id;
    });

    expect(unreachable).toEqual([]);
  });

  it('selects Direct Selection on bare A', () => {
    expect(toolIdForKey('a', false)).toBe('directSelect');
  });

  it('leaves Shift+S unbound because clone matches the shift state exactly', () => {
    expect(toolIdForKey('s', false)).toBe('clone');
    expect(toolIdForKey('s', true)).toBeNull();
  });

  it('fires a shift-less binding with Shift held when the key has no Shift sibling', () => {
    // Long-standing behaviour: `if (key === 'v') return 'move'` never examined the modifier.
    expect(toolIdForKey('v', true)).toBe('move');
    expect(toolIdForKey('v', false)).toBe('move');
  });

  it('prefers the exact shift match when a key carries both bindings', () => {
    expect(toolIdForKey('g', false)).toBe('gradient');
    expect(toolIdForKey('g', true)).toBe('bucket');
  });

  it('resolves every letter of the alphabet the way it ships', () => {
    // The whole dispatch surface in one pin, including which letters stay free. `d`, `f`, `x` and
    // `y` are unclaimed here on purpose: they belong to non-tool commands (defaults, zen mode, swap
    // colors, compare effects) that the keymap handles before it ever asks for a tool.
    const claimed: Record<string, ToolId> = {};

    for (const key of 'abcdefghijklmnopqrstuvwxyz') {
      for (const shift of [false, true]) {
        const tool = toolIdForKey(key, shift);

        if (tool) {
          claimed[`${shift ? 'Shift+' : ''}${key}`] = tool;
        }
      }
    }

    expect(claimed).toEqual({
      a: 'directSelect',
      'Shift+a': 'directSelect',
      b: 'brush',
      'Shift+b': 'brush',
      c: 'crop',
      'Shift+c': 'crop',
      e: 'eraser',
      'Shift+e': 'eraser',
      g: 'gradient',
      'Shift+g': 'bucket',
      h: 'hand',
      'Shift+h': 'hand',
      i: 'picker',
      'Shift+i': 'picker',
      j: 'heal',
      'Shift+j': 'heal',
      l: 'lasso',
      'Shift+l': 'liquify',
      m: 'marquee',
      'Shift+m': 'marquee',
      n: 'pencil',
      'Shift+n': 'pencil',
      o: 'dodgeBurn',
      'Shift+o': 'sponge',
      p: 'pen',
      'Shift+p': 'shape',
      s: 'clone',
      t: 'text',
      'Shift+t': 'text',
      u: 'smudge',
      'Shift+u': 'blurSharpen',
      v: 'move',
      'Shift+v': 'move',
      w: 'wand',
      'Shift+w': 'magneticLasso',
      z: 'zoom',
      'Shift+z': 'zoom',
    });
  });

  it('publishes the shortcut display strings the help dialog and tooltips show', () => {
    // Raw, before `keymap.displayShortcut` turns a chord into its platform form.
    const display = (id: ToolId): string => {
      const shortcut = toolShortcutDisplay(id);

      if (shortcut === null) {
        return '';
      }

      return shortcut.kind === 'chord' ? shortcut.chord : shortcut.display;
    };

    expect(Object.fromEntries(TOOL_IDS.map((id) => [id, display(id)]))).toEqual({
      move: 'V',
      transform: 'Cmd+T',
      marquee: 'M',
      lasso: 'L',
      magneticLasso: 'Shift+W',
      wand: 'W',
      crop: 'C',
      brush: 'B',
      pencil: 'N',
      eraser: 'E',
      bucket: 'Shift+G',
      gradient: 'G',
      clone: 'S',
      heal: 'J',
      dodgeBurn: 'O',
      sponge: 'Shift+O',
      blurSharpen: 'Shift+U',
      smudge: 'U',
      liquify: 'Shift+L',
      text: 'T',
      pen: 'P',
      directSelect: 'A',
      shape: 'Shift+P',
      picker: 'I',
      zoom: 'Z',
      hand: 'H',
    });
  });

  it('cycles a tool option from the marquee alone', () => {
    const cyclers = TOOL_IDS.filter((id) => {
      const { shortcut } = toolDefinition(id);

      return shortcut?.kind === 'key' && shortcut.cyclesOption !== undefined;
    });

    expect(cyclers).toEqual(['marquee']);

    const marquee = toolDefinition('marquee').shortcut;

    expect(marquee?.kind === 'key' ? marquee.cyclesOption : null).toBe('marqueeShape');
  });
});

describe('tool registry families', () => {
  for (const [family, members] of FAMILY_PINS) {
    it(`holds the pinned membership of ${family}`, () => {
      expect(toolsInFamily(family)).toEqual(members);
      // The definitions and the two lookups must tell the same story, or a consumer's answer would
      // depend on which one it happened to call.
      expect(TOOL_IDS.filter((id) => toolDefinition(id).families.includes(family))).toEqual(members);
      expect(TOOL_IDS.filter((id) => toolHasFamily(id, family))).toEqual(members);
    });
  }

  it('declares no family beyond the nine the consumers read', () => {
    const declared = new Set(TOOL_DEFINITIONS.flatMap((tool) => tool.families));

    expect([...declared].sort()).toEqual(FAMILY_PINS.map(([family]) => family).sort());
  });

  /*
   * The Channels panel prints both memberships as one either/or sentence — "the restriction reaches
   * these, and not those" — so an overlap or a gap would put a contradiction, or an omission, on
   * screen. Neither is reachable by type checking: `families` is a free list of union members.
   */
  it('splits every raster-writing tool into exactly one channel family', () => {
    const restricted = toolsInFamily('channel-restricted');
    const unrestricted = toolsInFamily('channel-unrestricted');

    expect(restricted.filter((id) => unrestricted.includes(id))).toEqual([]);
    // Every tool that lays down dabs, fills, or warps pixels answers the question one way or the
    // other; the tools left out (move, the selection family, text, pen, shape, picker, zoom, hand)
    // write no raster pixels, so the sentence has nothing to say about them.
    const rasterWriters = new Set([...toolsInFamily('paint-dab'), ...toolsInFamily('quick-mask-paused')]);

    expect([...restricted, ...unrestricted].sort()).toEqual([...rasterWriters].sort());
  });
});

describe('tool registry copy', () => {
  it('carries a paint chip label on exactly the paint-dab tools', () => {
    const withChip = TOOL_IDS.filter((id) => toolPaintChipLabel(id) !== null);

    expect(withChip).toEqual(toolsInFamily('paint-dab'));
    expect(Object.fromEntries(withChip.map((id) => [id, toolPaintChipLabel(id)]))).toEqual({
      brush: 'Brush',
      pencil: 'Pencil',
      eraser: 'Eraser',
      clone: 'Clone',
      heal: 'Heal',
      dodgeBurn: 'Dodge / Burn',
      sponge: 'Sponge',
      blurSharpen: 'Blur / Sharpen',
      smudge: 'Smudge',
    });
  });

  it('shortens exactly one label for the status bar', () => {
    // The drift that started IMP53: two `TOOL_LABELS` records disagreed about `bucket` by accident.
    // The difference is real — the status bar has a narrower width budget — so it is declared now,
    // and any *second* divergence has to be declared too rather than appearing on its own.
    expect(TOOL_IDS.filter((id) => toolStatusLabel(id) !== TOOL_LABELS[id])).toEqual(['bucket']);
    expect(TOOL_LABELS.bucket).toBe('Bucket Fill');
    expect(toolStatusLabel('bucket')).toBe('Bucket');
  });
});
