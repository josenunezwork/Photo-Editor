// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  EditorChromeSkeleton,
  type EditorChromeSeat,
} from './EditorChromeSkeleton';

const source = (file: string) =>
  readFileSync(resolve(import.meta.dirname, file), 'utf8');

/**
 * One row per seat: the surface it stands in for, the dimension utility that
 * reserves the seat, and CONTIGUOUS fragments of that surface's root class.
 *
 * The fragments are a pin, not a spot check. The skeleton's whole job is to be
 * the same size and the same colour as the thing that replaces it, and nothing
 * else in the tree notices when that stops being true — a surface can change its
 * background or its border edge in its own file and leave a skeleton that flashes
 * on every mount, with every existing test still green. Pinning the fragments
 * makes that edit fail here instead, next to the class stack it has to move with.
 *
 * Each fragment runs to a following utility or to the class attribute's closing
 * quote, and that is load-bearing rather than tidy. `bg-panel` is a PREFIX of
 * `bg-panel-raised`: a fragment that stopped at the bare token matched a rail
 * repainted to the raised surface and stayed green through the mutation audit
 * that was meant to catch exactly that. Do not trim these back to the token.
 */
const SEATS: ReadonlyArray<{
  readonly background: string;
  readonly border: string;
  readonly dimension: string | null;
  readonly seat: EditorChromeSeat;
  readonly surface: string;
  readonly surfaceRootFragments: readonly string[];
}> = [
  {
    background: 'bg-panel-raised',
    border: 'border-b border-strong',
    dimension: 'h-optionsbar',
    seat: 'options',
    surface: 'ToolOptionsBar.tsx',
    surfaceRootFragments: [
      'h-optionsbar min-w-0 items-center',
      'border-b border-strong bg-panel-raised px-3"',
    ],
  },
  {
    background: 'bg-panel',
    border: 'border-r border-strong',
    dimension: 'w-toolbar',
    seat: 'rail',
    surface: 'Toolbar.tsx',
    surfaceRootFragments: [
      'w-toolbar flex-col items-center border-r border-strong bg-panel py-2',
    ],
  },
  {
    background: 'bg-app',
    border: 'border-b border-strong',
    dimension: 'h-8 min-h-8 [@media(pointer:coarse)]:h-12 [@media(pointer:coarse)]:min-h-12',
    seat: 'tabs',
    surface: 'DocumentTabStrip.tsx',
    surfaceRootFragments: [
      'h-8 min-h-8 min-w-0 items-stretch border-b border-strong bg-app [@media(pointer:coarse)]:h-12 [@media(pointer:coarse)]:min-h-12"',
    ],
  },
  {
    // The dock is the one seat with NO dimension of its own. Its grid column is
    // `panelWidth`px, which the person drags anywhere between the dock's min and
    // max, so the real dock takes the column's width (`w-full`) rather than
    // `--panel-w`, which is only the default. A `w-panel` skeleton would reserve
    // 288px inside a 312px column and shift the moment the chunk arrived.
    background: 'bg-panel',
    border: 'border-l border-strong',
    dimension: null,
    seat: 'dock',
    surface: 'PanelDock.tsx',
    surfaceRootFragments: [
      'border-l border-strong bg-panel"',
      'w-full overflow-hidden graphite-dock border-l border-strong bg-panel [--pro-dock-split-handle-size:24px]',
    ],
  },
  {
    background: 'bg-app',
    border: 'border-t border-strong',
    dimension: 'h-statusbar',
    seat: 'status',
    surface: 'StatusBar.tsx',
    surfaceRootFragments: [
      'h-statusbar min-w-0 items-center gap-2 overflow-hidden border-t border-strong bg-app px-3 text-[11px] text-muted"',
    ],
  },
];

const seatElement = (seat: EditorChromeSeat) => {
  const { container } = render(<EditorChromeSkeleton seat={seat} />);
  const element = container.querySelector<HTMLElement>(
    '[data-editor-chrome-skeleton]',
  );

  if (!element) {
    throw new Error(`no skeleton rendered for seat "${seat}"`);
  }

  return element;
};

afterEach(cleanup);

describe('EditorChromeSkeleton', () => {
  it.each(SEATS)(
    'reserves the $seat seat with the dimension and edge its surface draws',
    ({ background, border, dimension, seat }) => {
      const element = seatElement(seat);
      const classes = [...element.classList];

      expect(element.getAttribute('data-editor-chrome-skeleton')).toBe(seat);
      // Whole class TOKENS, never substrings: `bg-panel` is a prefix of
      // `bg-panel-raised`, so a `toContain` on the joined string passes for the
      // wrong surface and a mutation audit walks straight past it.
      for (const token of [...border.split(' '), background]) {
        expect(classes).toContain(token);
      }

      if (dimension === null) {
        // Never reserve width the real dock would not: the column already has it.
        expect(classes.filter((token) => token.startsWith('w-'))).toEqual([]);
      } else {
        for (const token of dimension.split(' ')) {
          expect(classes).toContain(token);
        }
      }
    },
  );

  it.each(SEATS)('stays silent and decorative in the $seat seat', ({ seat }) => {
    const element = seatElement(seat);

    expect(element.tagName).toBe('DIV');
    expect(element.getAttribute('aria-hidden')).toBe('true');
    expect(element.textContent).toBe('');
    expect(element.childElementCount).toBe(0);
    // A placeholder announces nothing: no role to name, no busy state to report,
    // and no animation to sit behind `prefers-reduced-motion`.
    expect(element.getAttribute('role')).toBeNull();
    expect(element.getAttribute('aria-busy')).toBeNull();
    expect(element.getAttribute('aria-label')).toBeNull();
    expect(element.className).not.toMatch(/\banimate-/);
  });

  it.each(SEATS)(
    'matches the root class its $seat surface still renders',
    ({ surface, surfaceRootFragments }) => {
      const surfaceSource = source(surface);

      for (const fragment of surfaceRootFragments) {
        expect(surfaceSource).toContain(fragment);
      }
    },
  );

  it('covers every seat the shell can ask for, and stays boot-cheap', () => {
    const declared = new Set(SEATS.map((entry) => entry.seat));
    const shipped = source('EditorChromeSkeleton.tsx');

    expect(declared.size).toBe(SEATS.length);
    for (const seat of declared) {
      expect(shipped).toContain(`  ${seat}: '`);
    }
    // The boot chunk carries this module, because a Suspense fallback cannot
    // itself be lazy. It therefore stays markup-only: no imports, so nothing can
    // drag a graph into the cold boot behind it, and no hooks or store reads to
    // make a placeholder re-render.
    expect(shipped).not.toMatch(/^import\s/m);
    expect(shipped).not.toMatch(/\buse[A-Z]\w*\(/);
  });
});
