// @vitest-environment jsdom
import { act, cleanup, fireEvent, getRoles, logRoles, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { vectorSectionDisabledReason } from '@/lib/shell/propertiesPanelState';
import { createVectorFill, createVectorStroke } from '@/model/VectorContent';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { PropertiesPanel } from '@/ui/panels/PropertiesPanel';
import { TooltipProvider } from '@/ui/primitives';
import { VECTOR_ANCHOR_NAVIGATION_HELP, VECTOR_STYLE_COPY, vectorAppearancePosition, vectorStyleToggleLabel } from './vectorSectionCopy';

vi.stubGlobal('Path2D', class {
  moveTo() {}
  lineTo() {}
  bezierCurveTo() {}
  closePath() {}
});

/** jsdom has no 2D canvas; rendering the vector inspector only needs this shape. */
function stubCanvas2D(): () => void {
  const original = HTMLCanvasElement.prototype.getContext;
  const context = {
    canvas: { width: 1, height: 1 },
    globalAlpha: 1,
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineJoin: '',
    lineCap: '',
    miterLimit: 10,
    lineDashOffset: 0,
    globalCompositeOperation: 'source-over',
    clearRect: () => {},
    save: () => {},
    restore: () => {},
    clip: () => {},
    setLineDash: () => {},
    drawImage: () => {},
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createRadialGradient: () => ({ addColorStop: () => {} }),
    fill: () => {},
    stroke: () => {},
    getImageData: (_x: number, _y: number, width: number, height: number) => ({
      data: new Uint8ClampedArray(Math.max(4, width * height * 4)),
    }),
  };

  HTMLCanvasElement.prototype.getContext =
    (() => context) as unknown as typeof HTMLCanvasElement.prototype.getContext;

  return () => {
    HTMLCanvasElement.prototype.getContext = original;
  };
}

function stateProjection(element: HTMLElement): string {
  const states: string[] = [];

  for (const attribute of ['aria-disabled', 'aria-expanded', 'aria-pressed', 'aria-selected', 'aria-checked']) {
    if (element.hasAttribute(attribute)) {
      states.push(`${attribute}=${element.getAttribute(attribute)}`);
    }
  }

  if (element instanceof HTMLButtonElement && element.disabled) {
    states.push('disabled=true');
  }

  if (element instanceof HTMLInputElement) {
    states.push(`value=${JSON.stringify(element.value)}`);
    if (element.disabled) states.push('disabled=true');
    if (element.type === 'checkbox' || element.type === 'radio') {
      states.push(`checked=${element.checked}`);
    }
  }

  return states.length > 0 ? ` [${states.join(', ')}]` : '';
}

/**
 * Testing Library's role logger uses the same accessible-name algorithm as
 * `getByRole`. Pair those names with the DOM-ordered role nodes and the states
 * a screen reader exposes, while leaving generated Radix ids out of the pin.
 */
function accessibleTreeProjection(root: HTMLElement): string {
  let loggedRoles = '';
  const log = vi.spyOn(console, 'log').mockImplementation((value) => {
    loggedRoles += String(value);
  });

  try {
    logRoles(root);
  } finally {
    log.mockRestore();
  }

  const namesByRole = new Map<string, string[]>();
  let currentRole: string | null = null;
  const withoutAnsi = loggedRoles.replace(/\u001B\[[0-?]*[ -/]*[@-~]/gu, '');

  for (const line of withoutAnsi.split('\n')) {
    const role = /^([a-z][a-z0-9-]*):$/u.exec(line)?.[1];
    if (role) {
      currentRole = role;
      continue;
    }

    const name = /^Name "(.*)":$/u.exec(line)?.[1];
    if (name !== undefined && currentRole) {
      namesByRole.set(currentRole, [...(namesByRole.get(currentRole) ?? []), name]);
    }
  }

  const roleByElement = new Map<HTMLElement, { name: string; role: string }>();
  for (const [role, elements] of Object.entries(getRoles(root))) {
    if (role === 'generic') continue;
    const names = namesByRole.get(role) ?? [];
    elements.forEach((element, index) => {
      roleByElement.set(element, { name: names[index] ?? '', role });
    });
  }

  const projected = [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))]
    .filter((element) => roleByElement.has(element))
    .map((element) => {
      const entry = roleByElement.get(element)!;
      let depth = 0;
      let ancestor = element.parentElement;
      while (ancestor && root.contains(ancestor)) {
        if (roleByElement.has(ancestor)) depth += 1;
        if (ancestor === root) break;
        ancestor = ancestor.parentElement;
      }
      return `${'  '.repeat(depth)}${entry.role} ${JSON.stringify(entry.name)}${stateProjection(element)}`;
    });
  const text = root.textContent?.replace(/\s+/gu, ' ').trim() ?? '';

  return [`text ${JSON.stringify(text)}`, ...projected].join('\n');
}

let restoreCanvas: (() => void) | null = null;

beforeEach(() => {
  restoreCanvas = stubCanvas2D();
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setVectorSelection(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setVectorSelection(null);
  restoreCanvas?.();
  restoreCanvas = null;
});

describe('VectorSection accessible tree', () => {
  it('keeps its rendered text, roles, names, values, and disabled states stable', () => {
    useEditorStore.getState().newDocument(80, 60, 'transparent');
    useEditorStore.getState().setHubOpen(false);
    useEditorStore.getState().addShapeLayer('rect', { x: 10, y: 10, w: 20, h: 20 }, {
      fill: createVectorFill({ color: '#ff0000' }),
      stroke: createVectorStroke({ color: '#00ff00', width: 2, enabled: true }),
    });

    const { container } = render(
      <CanvasActionsProvider>
        <TooltipProvider>
          <PropertiesPanel />
        </TooltipProvider>
      </CanvasActionsProvider>,
    );
    const vectorSection = container.querySelector<HTMLElement>('[data-inspector-primary="vector"]');

    expect(vectorSection).not.toBeNull();
    expect(accessibleTreeProjection(vectorSection!)).toBe(
      [
        `text "Shape layer1 shape · 4 anchors${vectorAppearancePosition(0, 1)}FillOnStrokeOnCurrent colour #ff0000#FF0000Current colour #00ff00#00FF00GradientOffLinearWidthStroke widthpxCenterRoundRoundDashStroke dashpx${VECTOR_STYLE_COPY.dashScope}${VECTOR_STYLE_COPY.wholeLayer}Anchor4 anchors · none selected${VECTOR_ANCHOR_NAVIGATION_HELP}Anchor 110, 10Anchor 230, 10Anchor 330, 30Anchor 410, 30"`,
        'group "Appearance shape"',
        '  status ""',
        'status ""',
        'button "Fill enabled" [aria-pressed=true]',
        'button "Stroke enabled" [aria-pressed=true]',
        'button "Fill color" [aria-expanded=false]',
        'button "Stroke color" [aria-expanded=false]',
        'button "Gradient disabled" [aria-pressed=false]',
        'combobox "Gradient kind" [aria-disabled=true, aria-expanded=false]',
        'spinbutton "Stroke width" [value="2"]',
        'combobox "Stroke align" [aria-expanded=false]',
        'combobox "Stroke cap" [aria-expanded=false]',
        'combobox "Stroke join" [aria-expanded=false]',
        'spinbutton "Stroke dash" [value="0"]',
        'paragraph ""',
        'paragraph ""',
        'button "Vector path to selection"',
        'button "Rasterize vector layer"',
        'group "Anchor navigator"',
        '  paragraph ""',
        '  button "Previous anchor"',
        '  button "Next anchor"',
        '  list ""',
        '    listitem ""',
        '      button "Select anchor 1 of 4"',
        '    listitem ""',
        '      button "Select anchor 2 of 4"',
        '    listitem ""',
        '      button "Select anchor 3 of 4"',
        '    listitem ""',
        '      button "Select anchor 4 of 4"',
        '  button "Nudge selected anchor left" [aria-disabled=true]',
        '  button "Nudge selected anchor up" [aria-disabled=true]',
        '  button "Nudge selected anchor down" [aria-disabled=true]',
        '  button "Nudge selected anchor right" [aria-disabled=true]',
        'button "Convert anchor" [aria-disabled=true]',
        'button "Delete anchor" [aria-disabled=true]',
      ].join('\n'),
    );
  });
});

/*
 * Round 6, rule 12. `VectorStyleToggle` takes a parameter literally named
 * `disabledReason` and handed it to a Radix tooltip over a `disabled` native
 * button — which dispatches no pointer events and takes no focus, so the
 * tooltip could never open by mouse, keyboard or touch. The sentence is
 * computed once in `vectorSectionDisabledReason` and now rides the name too.
 */
describe('VectorSection names why a locked layer refuses its style toggles', () => {
  it('makes locked toggles keyboard reachable, refuses activation, and drops the refusal once unlocked', async () => {
    useEditorStore.getState().newDocument(80, 60, 'transparent');
    useEditorStore.getState().setHubOpen(false);
    useEditorStore.getState().addShapeLayer('rect', { x: 10, y: 10, w: 20, h: 20 }, {
      fill: createVectorFill({ color: '#ff0000' }),
      stroke: createVectorStroke({ color: '#00ff00', width: 2, enabled: true }),
    });

    const layerId = useEditorStore.getState().document?.layers.at(-1)?.id ?? '';
    useEditorStore.getState().setLayerLocked(layerId, true);

    render(
      <CanvasActionsProvider>
        <TooltipProvider>
          <PropertiesPanel />
        </TooltipProvider>
      </CanvasActionsProvider>,
    );

    const before = useEditorStore.getState();
    const layer = before.document?.layers.find(candidate => candidate.id === layerId);
    if (!layer) throw new Error('Missing vector fixture');
    const reason = vectorSectionDisabledReason(layer);
    const user = userEvent.setup();
    for (const [label, checked] of [[VECTOR_STYLE_COPY.fill, true], [VECTOR_STYLE_COPY.stroke, true], [VECTOR_STYLE_COPY.gradient, false]] as const) {
      const toggle = screen.getByRole('button', { name: vectorStyleToggleLabel(label, checked, reason) });
      expect(toggle.getAttribute('aria-disabled')).toBe('true');
      expect(toggle.hasAttribute('disabled')).toBe(false);
      act(() => toggle.focus());
      expect(document.activeElement).toBe(toggle);
      expect((await screen.findByRole('tooltip')).textContent).toBe(reason);
      await user.keyboard('{Enter} ');
      fireEvent.click(toggle);
      expect(useEditorStore.getState().document).toBe(before.document);
      expect(useEditorStore.getState().history).toBe(before.history);
      expect(toggle.getAttribute('aria-pressed')).toBe(String(checked));
      act(() => toggle.blur());
    }

    cleanup();
    useEditorStore.getState().setLayerLocked(layerId, false);

    render(
      <CanvasActionsProvider>
        <TooltipProvider>
          <PropertiesPanel />
        </TooltipProvider>
      </CanvasActionsProvider>,
    );

    // No refusal, no sentence: the name is the state alone.
    expect(screen.getByRole('button', { name: 'Fill enabled' }).getAttribute('aria-label'))
      .toBe('Fill enabled');
  });
});
