// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { TransientCanvasMarksOverlay } from './TransientCanvasMarksOverlay';
import {
  TRANSIENT_CANVAS_MARK_HOVER_AUDITION_EVENT_V1,
  TRANSIENT_CANVAS_MARK_PIN_SIZE_PX,
  type TransientCanvasMarkV1,
} from './transientCanvasMarkPainters';

afterEach(cleanup);

const OVERLAY_SOURCE = readFileSync(
  resolve(process.cwd(), 'src/ui/canvas/overlay/TransientCanvasMarksOverlay.tsx'),
  'utf8',
);

function mark(id: string, ordinal: number, anchor: { x: number; y: number }): TransientCanvasMarkV1 {
  return {
    id,
    label: `Look finding ${String(ordinal)}: something measurable`,
    ordinal,
    rect: { x: anchor.x - 10, y: anchor.y - 10, width: 20, height: 20 },
    anchor,
  };
}

const viewport = { panX: 0, panY: 0, zoom: 1 };
const canvasSize = { width: 300, height: 200 };

function renderOverlay(overrides: Partial<Parameters<typeof TransientCanvasMarksOverlay>[0]> = {}) {
  const onActivate = vi.fn();
  const onAudition = vi.fn();
  const view = render(
    <TransientCanvasMarksOverlay
      activeMarkId={null}
      canvasSize={canvasSize}
      marks={[mark('a', 1, { x: 40, y: 40 }), mark('b', 2, { x: 120, y: 90 })]}
      onActivate={onActivate}
      onAudition={onAudition}
      regionLabel="Look findings"
      viewport={viewport}
      {...overrides}
    />,
  );
  return { onActivate, onAudition, view };
}

describe('the transient marks overlay', () => {
  it('renders a labelled region whose wrapper takes no pointer events', () => {
    renderOverlay();
    const region = screen.getByRole('group', { name: 'Look findings' });
    expect(region.className).toContain('pointer-events-none');
    expect(region.getAttribute('data-automation-workspace-host')).toBe('true');
  });

  it('gives every pin a ≥ 44 px hit target that does take pointer events', () => {
    renderOverlay();
    const pins = screen.getAllByRole('button');
    expect(pins).toHaveLength(2);
    for (const pin of pins) {
      expect(pin.className).toContain('pointer-events-auto');
      expect(pin.style.minWidth).toBe(`${String(TRANSIENT_CANVAS_MARK_PIN_SIZE_PX)}px`);
      expect(pin.style.minHeight).toBe(`${String(TRANSIENT_CANVAS_MARK_PIN_SIZE_PX)}px`);
    }
  });

  it('omits an offscreen anchor instead of floating a detached pin', () => {
    renderOverlay({ marks: [mark('a', 1, { x: 40, y: 40 }), mark('b', 2, { x: 9_000, y: 9_000 })] });
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('renders nothing at all for an empty mark list', () => {
    const { container } = render(
      <TransientCanvasMarksOverlay
        activeMarkId={null}
        canvasSize={canvasSize}
        marks={[]}
        onActivate={() => undefined}
        regionLabel="Look findings"
        viewport={viewport}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('auditions on focus and mouse hover, and clears on blur and leave', () => {
    const { onAudition, onActivate } = renderOverlay();
    const [first] = screen.getAllByRole('button');
    fireEvent.focus(first!);
    expect(onAudition).toHaveBeenLastCalledWith('a');
    fireEvent.blur(first!);
    expect(onAudition).toHaveBeenLastCalledWith(null);
    // React synthesises pointerleave from pointerout, which is what a real
    // browser delivers and what jsdom can dispatch.
    fireEvent.pointerMove(first!, { pointerType: 'mouse', buttons: 0 });
    expect(onAudition).toHaveBeenLastCalledWith('a');
    fireEvent.pointerOut(first!, { pointerType: 'mouse' });
    expect(onAudition).toHaveBeenLastCalledWith(null);
    // An audition is never an activation.
    expect(onActivate).not.toHaveBeenCalled();
  });

  /*
    CR8-evidence's regression, measured in Chromium at 375 x 812 on 2026-09-05.

    CR1's phone peek hands focus into the owner's strip by focusing the host
    REGION — a `tabindex="-1"` container inside the workspace boundary, never a
    control — so a press anywhere on the strip blurred the auditioned pin and
    this boundary's "one last clear" took down the very frame the strip was
    offering to approve. The strip and the pins are two surfaces of ONE review.
  */
  it('does not read a host hand-off inside the workspace boundary as a departure', () => {
    const { onAudition } = renderOverlay();
    const [first] = screen.getAllByRole('button');
    fireEvent.focus(first!);
    expect(onAudition).toHaveBeenLastCalledWith('a');

    const boundary = window.document.createElement('div');
    boundary.setAttribute('data-automation-workspace-host', 'true');
    const host = window.document.createElement('div');
    host.tabIndex = -1;
    boundary.append(host);
    window.document.body.append(boundary);

    fireEvent.blur(first!, { relatedTarget: host });
    expect(onAudition).toHaveBeenLastCalledWith('a');

    // A control the operator actually chose still is a departure, boundary or
    // not: this exempts the hand-off, never the gesture.
    const control = window.document.createElement('button');
    boundary.append(control);
    fireEvent.blur(first!, { relatedTarget: control });
    expect(onAudition).toHaveBeenLastCalledWith(null);

    fireEvent.focus(first!);
    const outside = window.document.createElement('div');
    outside.tabIndex = -1;
    window.document.body.append(outside);
    fireEvent.blur(first!, { relatedTarget: outside });
    expect(onAudition).toHaveBeenLastCalledWith(null);
    boundary.remove();
    outside.remove();
  });

  /*
    The phantom cursor a tap leaves behind. Chromium re-hit-tests when the DOM
    changes under a resting pointer and fires `pointerover`/`pointerenter` with
    `pointerType: 'mouse'` and NO movement — measured at 375 x 812 on
    2026-09-04, where it auditioned a Look finding nobody had chosen and left
    the operator's genuine first tap as the pair's committing second gesture.
  */
  it('does not audition for a boundary event that carries no movement', () => {
    const { onAudition } = renderOverlay();
    const [first] = screen.getAllByRole('button');
    fireEvent.pointerOver(first!, { pointerType: 'mouse', buttons: 0 });
    fireEvent.pointerEnter(first!, { pointerType: 'mouse', buttons: 0 });
    expect(onAudition).not.toHaveBeenCalled();
    // The move that a genuine hover always carries with it still auditions.
    fireEvent.pointerMove(first!, { pointerType: 'mouse', buttons: 0 });
    expect(onAudition).toHaveBeenLastCalledWith('a');
  });

  /*
    One tap is one gesture. The browser spends it as focus-then-click, and the
    owner can stage its speculative frame in between — measured at 5 ms in
    Chromium on 2026-09-04 — so an unguarded pin resolves on its FIRST tap.
    A hover or a Tab is a different gesture from the click that follows it, and
    both still activate.
  */
  it('does not activate on the press whose own focus auditioned the pin', () => {
    const { onActivate, onAudition } = renderOverlay();
    const [first] = screen.getAllByRole('button');
    fireEvent.pointerDown(first!, { pointerType: 'touch' });
    fireEvent.focus(first!);
    expect(onAudition).toHaveBeenLastCalledWith('a');
    fireEvent.click(first!);
    expect(onActivate).not.toHaveBeenCalled();
    // The next tap is a separate gesture and reaches the owner.
    fireEvent.pointerDown(first!, { pointerType: 'touch' });
    fireEvent.click(first!);
    expect(onActivate).toHaveBeenCalledWith('a');
  });

  /*
    CR6b — a mark host that does not audition AT ALL.

    The post-edit change hotspots supply `onActivate` and nothing else: a pin
    explains what already committed, so there is no speculative correction to
    stage and no audition for a click to resolve prematurely. Recording a
    press-audition for such a host anyway swallowed every pointer and touch
    activation forever — the reading was reachable only by Tab then Enter.
    Chromium proved it twice: the desktop and phone Cut B scenarios each
    reached a pin, pressed it, and got no Pixel Provenance dialog.
  */
  it('activates on the first press when the host does not audition at all', () => {
    const onActivate = vi.fn();
    render(
      <TransientCanvasMarksOverlay
        activeMarkId={null}
        canvasSize={canvasSize}
        marks={[mark('a', 1, { x: 40, y: 40 })]}
        onActivate={onActivate}
        regionLabel="Change hotspots"
        viewport={viewport}
      />,
    );
    const [pin] = screen.getAllByRole('button');
    fireEvent.pointerDown(pin!, { pointerType: 'touch' });
    fireEvent.focus(pin!);
    fireEvent.click(pin!);
    expect(onActivate).toHaveBeenCalledWith('a');
    // And the same pin pressed again explains again rather than escalating.
    fireEvent.pointerDown(pin!, { pointerType: 'touch' });
    fireEvent.focus(pin!);
    fireEvent.click(pin!);
    expect(onActivate).toHaveBeenCalledTimes(2);
  });

  it('activates when the audition came from a hover or a Tab', () => {
    const { onActivate } = renderOverlay({ activeMarkId: 'a' });
    const [first] = screen.getAllByRole('button');
    // Already current: this press's focus is not what made it so.
    fireEvent.pointerDown(first!, { pointerType: 'mouse' });
    fireEvent.focus(first!);
    fireEvent.click(first!);
    expect(onActivate).toHaveBeenCalledWith('a');
  });

  it('asks once per stay, not once per pointer sample', () => {
    const { onAudition } = renderOverlay();
    const [first] = screen.getAllByRole('button');
    for (let sample = 0; sample < 5; sample += 1) {
      fireEvent.pointerMove(first!, { pointerType: 'mouse', buttons: 0 });
    }
    expect(onAudition.mock.calls.filter(([id]) => id === 'a')).toHaveLength(1);
    // Leaving and coming back is a new stay, and auditions again.
    fireEvent.pointerOut(first!, { pointerType: 'mouse' });
    fireEvent.pointerMove(first!, { pointerType: 'mouse', buttons: 0 });
    expect(onAudition.mock.calls.filter(([id]) => id === 'a')).toHaveLength(2);
  });

  /*
    jsdom's synthetic pointer events carry neither `pointerType` nor `buttons`
    (both arrive as null), so the touch/held-button rule cannot be expressed
    here at all. It lives in `transientCanvasMarkHoverAuditionsV1`, is unit
    tested directly beside the painter, and is exercised for real by the
    touch browser spec. What this file can prove is that the component asks.
  */
  it('consults the hover rule rather than auditioning on any pointer', () => {
    expect(OVERLAY_SOURCE).toContain('transientCanvasMarkHoverAuditionsV1(event.pointerType, event.buttons)');
    // And it asks from the one event that proves the pointer actually moved.
    expect(TRANSIENT_CANVAS_MARK_HOVER_AUDITION_EVENT_V1).toBe('onPointerMove');
    expect(OVERLAY_SOURCE).toContain(`${TRANSIENT_CANVAS_MARK_HOVER_AUDITION_EVENT_V1}={(event) => {`);
    expect(OVERLAY_SOURCE).not.toContain('onPointerEnter');
  });

  it('activates once per click and never captures the pointer or drags', () => {
    const { onActivate } = renderOverlay();
    const [first] = screen.getAllByRole('button');
    // jsdom has no pointer-capture implementation; install one so the spy can
    // prove the component never reaches for it.
    (first as HTMLElement & { setPointerCapture: (pointerId: number) => void }).setPointerCapture = () => undefined;
    const capture = vi.spyOn(first!, 'setPointerCapture');
    fireEvent.pointerDown(first!, { pointerType: 'mouse', buttons: 1 });
    fireEvent.pointerMove(first!, { pointerType: 'mouse', buttons: 1, clientX: 90 });
    fireEvent.pointerUp(first!, { pointerType: 'mouse' });
    expect(onActivate).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
    fireEvent.click(first!);
    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(onActivate).toHaveBeenCalledWith('a');
  });

  it('stops pointer events from reaching the canvas beneath it', () => {
    const onCanvasPointerDown = vi.fn();
    render(
      <div onPointerDown={onCanvasPointerDown}>
        <TransientCanvasMarksOverlay
          activeMarkId={null}
          canvasSize={canvasSize}
          marks={[mark('a', 1, { x: 40, y: 40 })]}
          onActivate={() => undefined}
          regionLabel="Look findings"
          viewport={viewport}
        />
      </div>,
    );
    fireEvent.pointerDown(screen.getByRole('button'), { pointerType: 'mouse', buttons: 1, bubbles: true });
    expect(onCanvasPointerDown).not.toHaveBeenCalled();
  });

  it('marks exactly the active pin as pressed', () => {
    renderOverlay({ activeMarkId: 'b' });
    const pins = screen.getAllByRole('button');
    expect(pins.map((pin) => pin.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
    expect(pins.map((pin) => pin.getAttribute('data-transient-canvas-mark-active'))).toEqual(['false', 'true']);
  });

  it('reprojects with zoom and pan rather than caching screen positions', () => {
    const { view } = renderOverlay();
    const before = screen.getAllByRole('button')[0]!.style.left;
    view.rerender(
      <TransientCanvasMarksOverlay
        activeMarkId={null}
        canvasSize={canvasSize}
        marks={[mark('a', 1, { x: 40, y: 40 }), mark('b', 2, { x: 120, y: 90 })]}
        onActivate={() => undefined}
        regionLabel="Look findings"
        viewport={{ panX: 10, panY: 0, zoom: 2 }}
      />,
    );
    expect(screen.getAllByRole('button')[0]!.style.left).not.toBe(before);
    expect(screen.getAllByRole('button')[0]!.style.left).toBe('90px');
  });

  /*
    §11.28 — the phone case the cr6 browser repair flagged and left open: two
    findings in one 3 x 3 cell share an anchor, so both pins drew at ONE point
    and only the later-painted one could be touched. Once a phone is in peek
    the rows that are their other surface are inert, so the covered finding was
    unreachable outright.
  */
  it('gives two pins sharing an anchor two separate 44 px targets', () => {
    const onActivate = vi.fn();
    render(
      <TransientCanvasMarksOverlay
        activeMarkId={null}
        canvasSize={{ width: 800, height: 800 }}
        marks={[
          { id: 'one', label: 'Look finding 1 of 2', ordinal: 1, rect: { x: 0, y: 0, width: 300, height: 300 }, anchor: { x: 150, y: 150 } },
          { id: 'two', label: 'Look finding 2 of 2', ordinal: 2, rect: { x: 0, y: 0, width: 300, height: 300 }, anchor: { x: 150, y: 150 } },
        ]}
        onActivate={onActivate}
        regionLabel="Look findings"
        viewport={{ panX: 0, panY: 0, zoom: 1 }}
      />,
    );
    const pins = Array.from(document.querySelectorAll<HTMLElement>('[data-transient-canvas-mark-id]'));
    expect(pins).toHaveLength(2);
    const top = pins.map((pin) => Number.parseFloat(pin.style.top));
    const left = pins.map((pin) => Number.parseFloat(pin.style.left));
    expect(left[0]).toBe(left[1]);
    expect(Math.abs((top[0] ?? 0) - (top[1] ?? 0))).toBeGreaterThanOrEqual(44);
    // Both are still activatable, which is the whole point.
    for (const pin of pins) expect(pin.getAttribute('aria-label')).toBeTruthy();
  });
});
