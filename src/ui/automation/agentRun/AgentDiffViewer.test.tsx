// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import {
  AGENT_DIFF_AFTER_ALT,
  AGENT_DIFF_BEFORE_ALT,
  AGENT_DIFF_HEATMAP_ALT,
  AGENT_DIFF_TWO_UP_MIN_CONTAINER_PX,
  AgentDiffViewer,
  agentDiffCaptionLine,
  agentDiffParameterLabel,
  agentDiffParameterValue,
} from './AgentDiffViewer';

const BEFORE_URL = 'data:image/png;base64,QkVGT1JF';
const AFTER_URL = 'data:image/png;base64,QUZURVI=';
const HEATMAP_URL = 'data:image/png;base64,SEVBVA==';

function renderViewer(overrides: Partial<Parameters<typeof AgentDiffViewer>[0]> = {}) {
  return render(
    <AgentDiffViewer
      afterDataUrl={AFTER_URL}
      beforeDataUrl={BEFORE_URL}
      heatmapDataUrl={HEATMAP_URL}
      height={90}
      width={160}
      {...overrides}
    />,
  );
}

afterEach(cleanup);

describe('AgentDiffViewer caption humanization', () => {
  it('humanizes parameter labels like the proposal review card', () => {
    expect(agentDiffParameterLabel('opacityBps')).toBe('Opacity');
    expect(agentDiffParameterLabel('gimpshop.apply_portable_look')).toBe('apply portable look');
    expect(agentDiffParameterLabel('blend-mode')).toBe('blend mode');
  });

  it('humanizes validated scalar values with the review-card unit rules', () => {
    expect(agentDiffParameterValue('opacityBps', 4000)).toBe('40%');
    expect(agentDiffParameterValue('milliDegrees', 90000)).toBe('90°');
    expect(agentDiffParameterValue('radius', 12)).toBe('12 px');
    expect(agentDiffParameterValue('lineHeight', 1.5)).toBe('1.5×');
    expect(agentDiffParameterValue('mode', 'multiply')).toBe('multiply');
    expect(agentDiffParameterValue('enabled', true)).toBe('true');
    expect(agentDiffParameterValue('mask', null)).toBe('none');
  });

  it('renders before → after lines, and after-only lines when before is unknown', () => {
    expect(
      agentDiffCaptionLine({ parameter: 'opacityBps', beforeValue: 4000, afterValue: 6000 }),
    ).toBe('Opacity: 40% → 60%');
    expect(agentDiffCaptionLine({ parameter: 'milliDegrees', afterValue: 90000 })).toBe(
      'milliDegrees: 90°',
    );
  });

  it('shows the caption list as plain local text', () => {
    renderViewer({
      parameterDeltas: [
        { parameter: 'opacityBps', beforeValue: 4000, afterValue: 6000 },
        { parameter: 'radius', afterValue: 12 },
      ],
    });
    const list = screen.getByRole('list', { name: 'Changed parameters' });
    expect(list.textContent).toContain('Opacity: 40% → 60%');
    expect(list.textContent).toContain('radius: 12 px');
  });

  it('omits the caption block entirely when there are no deltas', () => {
    renderViewer();
    expect(screen.queryByRole('list', { name: 'Changed parameters' })).toBeNull();
  });
});

describe('AgentDiffViewer modes', () => {
  it('starts side-by-side with the exact before/after alt texts', () => {
    renderViewer();
    const before = screen.getByAltText(AGENT_DIFF_BEFORE_ALT) as HTMLImageElement;
    const after = screen.getByAltText(AGENT_DIFF_AFTER_ALT) as HTMLImageElement;
    expect(before.src).toBe(BEFORE_URL);
    expect(after.src).toBe(AFTER_URL);
    expect(
      (screen.getByRole('button', { name: 'Side-by-side' }) as HTMLButtonElement).getAttribute(
        'aria-pressed',
      ),
    ).toBe('true');
    expect(screen.queryByRole('slider')).toBeNull();
  });

  it('switches between all four modes and keeps exact alt texts in each', async () => {
    const user = userEvent.setup();
    renderViewer();

    await user.click(screen.getByRole('button', { name: 'Wipe' }));
    expect(screen.getByAltText(AGENT_DIFF_BEFORE_ALT)).not.toBeNull();
    expect(screen.getByAltText(AGENT_DIFF_AFTER_ALT)).not.toBeNull();
    expect(screen.getByRole('slider', { name: 'Wipe divider position' })).not.toBeNull();

    await user.click(screen.getByRole('button', { name: 'Onion-skin' }));
    expect(screen.queryByRole('slider', { name: 'Wipe divider position' })).toBeNull();
    expect(screen.getByRole('slider', { name: 'After opacity' })).not.toBeNull();
    expect(screen.getByAltText(AGENT_DIFF_BEFORE_ALT)).not.toBeNull();
    expect(screen.getByAltText(AGENT_DIFF_AFTER_ALT)).not.toBeNull();

    await user.click(screen.getByRole('button', { name: 'Heatmap' }));
    const heatmap = screen.getByAltText(AGENT_DIFF_HEATMAP_ALT) as HTMLImageElement;
    expect(heatmap.src).toBe(HEATMAP_URL);
    expect(screen.getByAltText(AGENT_DIFF_AFTER_ALT)).not.toBeNull();

    await user.click(screen.getByRole('button', { name: 'Side-by-side' }));
    expect(screen.queryByAltText(AGENT_DIFF_HEATMAP_ALT)).toBeNull();
    expect(screen.getByAltText(AGENT_DIFF_BEFORE_ALT)).not.toBeNull();
  });

  it('keeps every mode button a real, keyboard-reachable button', () => {
    renderViewer();
    for (const name of ['Side-by-side', 'Wipe', 'Onion-skin', 'Heatmap']) {
      const button = screen.getByRole('button', { name }) as HTMLButtonElement;
      // type="button" so a wrapping form can never submit; enabled buttons
      // stay in the tab order. (Arrow-key stepping is proven by the wipe
      // divider suite below.)
      expect(button.type).toBe('button');
      expect(button.disabled).toBe(false);
      expect(button.tabIndex).toBe(0);
    }
  });
});

describe('AgentDiffViewer container-driven layout', () => {
  // The viewer lives in the resizable Agent Run column (380–640px), where the
  // `sm:` viewport breakpoint is always true — a viewport-driven grid rendered
  // the Keep/Undo evidence two-up even at ~166px per frame. The section is its
  // own inline-size container and the grid branches on THAT width.
  it('marks its root as the query container and drives the two-up grid from it', () => {
    renderViewer();
    const section = screen.getByRole('region', { name: 'Checkpoint Visual Diff' });
    expect(section.className.split(' ')).toContain('cq-inline');
    const before = screen.getByAltText(AGENT_DIFF_BEFORE_ALT);
    const grid = before.closest('figure')?.parentElement as HTMLElement;
    const classes = grid.className.split(' ');
    expect(classes).toContain('cq-grid-pair');
    // The regression: any viewport-breakpoint column class on this grid.
    expect(grid.className).not.toMatch(/(?:sm|md|lg|xl):grid-cols/);
  });

  it('stacks below the column minimum: the threshold sits above 380px', () => {
    // 380 is the Agent Run column's resize floor. If the two-up threshold ever
    // drops to or below it, the fixed two-up-at-166px defect comes back.
    expect(AGENT_DIFF_TWO_UP_MIN_CONTAINER_PX).toBeGreaterThan(380);
    // The e2e comparator contract pins the initial mode at every width.
    renderViewer();
    expect(
      screen.getByRole('button', { name: 'Side-by-side' }).getAttribute('aria-pressed'),
    ).toBe('true');
  });
});

describe('AgentDiffViewer wipe divider', () => {
  it('moves 2% per arrow key and 10% with Shift, clamped to 0..100', async () => {
    const user = userEvent.setup();
    renderViewer();
    await user.click(screen.getByRole('button', { name: 'Wipe' }));
    const slider = screen.getByRole('slider', { name: 'Wipe divider position' });
    expect(slider.getAttribute('aria-valuenow')).toBe('50');

    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(slider.getAttribute('aria-valuenow')).toBe('52');
    fireEvent.keyDown(slider, { key: 'ArrowRight', shiftKey: true });
    expect(slider.getAttribute('aria-valuenow')).toBe('62');
    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    expect(slider.getAttribute('aria-valuenow')).toBe('60');
    fireEvent.keyDown(slider, { key: 'ArrowDown', shiftKey: true });
    expect(slider.getAttribute('aria-valuenow')).toBe('50');
    fireEvent.keyDown(slider, { key: 'ArrowUp' });
    expect(slider.getAttribute('aria-valuenow')).toBe('52');

    fireEvent.keyDown(slider, { key: 'End' });
    expect(slider.getAttribute('aria-valuenow')).toBe('100');
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(slider.getAttribute('aria-valuenow')).toBe('100');
    fireEvent.keyDown(slider, { key: 'Home' });
    expect(slider.getAttribute('aria-valuenow')).toBe('0');
    fireEvent.keyDown(slider, { key: 'ArrowLeft', shiftKey: true });
    expect(slider.getAttribute('aria-valuenow')).toBe('0');
  });

  it('ignores unrelated keys so panel shortcuts are not swallowed', async () => {
    const user = userEvent.setup();
    renderViewer();
    await user.click(screen.getByRole('button', { name: 'Wipe' }));
    const slider = screen.getByRole('slider', { name: 'Wipe divider position' });
    fireEvent.keyDown(slider, { key: 'a' });
    fireEvent.keyDown(slider, { key: 'Enter' });
    expect(slider.getAttribute('aria-valuenow')).toBe('50');
  });

  it('is draggable: pointer position maps to the divider percentage', async () => {
    const user = userEvent.setup();
    renderViewer();
    await user.click(screen.getByRole('button', { name: 'Wipe' }));
    const slider = screen.getByRole('slider', { name: 'Wipe divider position' });
    const stage = slider.parentElement as HTMLDivElement;
    stage.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: 200,
        bottom: 100,
        width: 200,
        height: 100,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    // jsdom lacks PointerEvent; a MouseEvent with a pointer type carries clientX.
    const firePointer = (type: string, clientX: number) =>
      fireEvent(slider, new MouseEvent(type, { bubbles: true, cancelable: true, clientX }));

    firePointer('pointerdown', 150);
    expect(slider.getAttribute('aria-valuenow')).toBe('75');
    firePointer('pointermove', 20);
    expect(slider.getAttribute('aria-valuenow')).toBe('10');
    firePointer('pointermove', -50);
    expect(slider.getAttribute('aria-valuenow')).toBe('0');
    firePointer('pointerup', 0);
    firePointer('pointermove', 180);
    expect(slider.getAttribute('aria-valuenow')).toBe('0');
  });

  it('clips the after image at the divider position', async () => {
    const user = userEvent.setup();
    renderViewer();
    await user.click(screen.getByRole('button', { name: 'Wipe' }));
    const after = screen.getByAltText(AGENT_DIFF_AFTER_ALT) as HTMLImageElement;
    expect(after.style.clipPath).toBe('inset(0 0 0 50%)');
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Wipe divider position' }), {
      key: 'ArrowRight',
      shiftKey: true,
    });
    expect(after.style.clipPath).toBe('inset(0 0 0 60%)');
  });
});

describe('AgentDiffViewer onion skin', () => {
  it('drives the after-image opacity from the slider', async () => {
    const user = userEvent.setup();
    renderViewer();
    await user.click(screen.getByRole('button', { name: 'Onion-skin' }));
    const after = screen.getByAltText(AGENT_DIFF_AFTER_ALT) as HTMLImageElement;
    expect(after.style.opacity).toBe('0.5');
    const slider = screen.getByRole('slider', { name: 'After opacity' });
    for (let step = 0; step < 20; step += 1) fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    expect(after.style.opacity).toBe('0.3');
    fireEvent.keyDown(slider, { key: 'End' });
    expect(after.style.opacity).toBe('1');
  });
});

describe('AgentDiffViewer without a heatmap', () => {
  it('disables the Heatmap mode with a local reason instead of hiding it', () => {
    renderViewer({ heatmapDataUrl: null });
    const heatmapButton = screen.getByRole('button', { name: 'Heatmap' }) as HTMLButtonElement;
    expect(heatmapButton.disabled).toBe(true);
    expect(heatmapButton.title).toBe('No heatmap was produced for this checkpoint');
    expect(screen.queryByAltText(AGENT_DIFF_HEATMAP_ALT)).toBeNull();
  });

  it('falls back to side-by-side when the heatmap disappears mid-view', async () => {
    const user = userEvent.setup();
    const view = renderViewer();
    await user.click(screen.getByRole('button', { name: 'Heatmap' }));
    expect(screen.getByAltText(AGENT_DIFF_HEATMAP_ALT)).not.toBeNull();

    view.rerender(
      <AgentDiffViewer afterDataUrl={AFTER_URL} beforeDataUrl={BEFORE_URL} heatmapDataUrl={null} />,
    );
    expect(screen.queryByAltText(AGENT_DIFF_HEATMAP_ALT)).toBeNull();
    expect(screen.getByAltText(AGENT_DIFF_BEFORE_ALT)).not.toBeNull();
    expect(screen.getByAltText(AGENT_DIFF_AFTER_ALT)).not.toBeNull();
  });
});
